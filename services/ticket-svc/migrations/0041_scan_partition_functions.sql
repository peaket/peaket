-- 입장 스캔 기록·스캐너 변경분의 월 파티션 함수 셋(ADR-0588, ADR-0458과 같은 방식). 정비 역할은 표 주인의 권한으로 도는 이 함수들만 부른다.
-- 공용 함수(0026)와 따로 둔 까닭: 이 두 표에는 DEFAULT 파티션이 있어 그 달의 행을 옮겨야 붙고, 지우는 때를 날짜가 아니라 회차의 입장 기록 마감으로 정한다.
-- 잠금 기다림은 0.3초다. 교착 검사(1초)보다 짧아, 스캔 저장과 서로 기다리게 되면 늘 정비가 물러난다.

-- p_start(한국 시각 1일)의 달 파티션을 만들고, DEFAULT에 있던 그 달의 행을 옮긴 뒤 붙인다
CREATE FUNCTION public.peaket_scan_partition_attach(p_parent text, p_start date)
RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET lock_timeout = '300ms'
AS $peaket$
DECLARE
  v_month date := date_trunc('month', now() AT TIME ZONE 'Asia/Seoul')::date;
  v_name text;
  v_from uuid;
  v_to uuid;
  v_parent oid;
  v_found record;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION USING ERRCODE = '25000', MESSAGE = '파티션 함수는 READ COMMITTED 트랜잭션에서만 부른다';
  END IF;
  IF (p_parent IN ('scan_event', 'scanner_change')) IS NOT TRUE THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = '파티션을 붙일 수 있는 표가 아니다';
  END IF;
  IF (p_start BETWEEN date '2020-01-01' AND (v_month + interval '6 months')::date) IS NOT TRUE OR extract(day FROM p_start) <> 1 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = '파티션을 붙일 수 있는 날짜가 아니다';
  END IF;
  v_name := p_parent || '_p' || to_char(p_start::timestamp, 'YYYYMM');
  -- 앞 48비트가 한국 시각 1일 0시의 유닉스 밀리초, 나머지는 0(packages/platform의 uuidLowerBound와 같다)
  v_from := (lpad(to_hex((extract(epoch FROM p_start::timestamp AT TIME ZONE 'Asia/Seoul') * 1000)::bigint), 12, '0') || repeat('0', 20))::uuid;
  v_to := (lpad(to_hex((extract(epoch FROM (p_start::timestamp + interval '1 month') AT TIME ZONE 'Asia/Seoul') * 1000)::bigint), 12, '0') || repeat('0', 20))::uuid;

  -- 부모의 쓰기를 먼저 막는다. 막지 않으면 DEFAULT로 가던 저장이 붙인 뒤의 경계에 걸려 오류(23514)로 끝난다. 읽기는 막지 않는다
  EXECUTE format('LOCK TABLE ONLY public.%I IN SHARE ROW EXCLUSIVE MODE', p_parent);
  v_parent := format('public.%I', p_parent)::regclass;
  SELECT c.relkind AS kind, c.relowner = p.relowner AS same_owner, i.inhparent AS parent, coalesce(i.inhdetachpending, false) AS detaching INTO v_found
  FROM pg_class c JOIN pg_class p ON p.oid = v_parent LEFT JOIN pg_inherits i ON i.inhrelid = c.oid
  WHERE c.relnamespace = 'public'::regnamespace AND c.relname = v_name;
  IF FOUND THEN
    IF v_found.kind = 'r' AND v_found.same_owner AND v_found.parent = v_parent AND NOT v_found.detaching THEN
      RETURN 'exists';
    END IF;
    -- 만들기와 붙이기가 한 트랜잭션이라 떨어진 같은 이름의 표는 이 함수가 남긴 것이 아니다
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = format('같은 이름의 다른 표가 있거나 떼는 중이다: %s', v_name);
  END IF;
  EXECUTE format('CREATE TABLE public.%I (LIKE public.%I INCLUDING DEFAULTS INCLUDING CONSTRAINTS)', v_name, p_parent);
  EXECUTE format('LOCK TABLE ONLY public.%I IN ACCESS EXCLUSIVE MODE', p_parent || '_default');
  EXECUTE format('INSERT INTO public.%I SELECT * FROM ONLY public.%I WHERE event_id >= $1 AND event_id < $2', v_name, p_parent || '_default') USING v_from, v_to;
  EXECUTE format('DELETE FROM ONLY public.%I WHERE event_id >= $1 AND event_id < $2', p_parent || '_default') USING v_from, v_to;
  EXECUTE format('ALTER TABLE public.%I ATTACH PARTITION public.%I FOR VALUES FROM (%L) TO (%L)', p_parent, v_name, v_from, v_to);
  RETURN 'created';
END;
$peaket$;
--> statement-breakpoint
-- 파티션 하나에 든 회차마다 행 수와, 지울 수 있는지: KEEP 아직 기한 안, HELD 기한은 지났지만 남긴다, EXPIRED 지운다.
-- 기한은 입장 기록 마감(마감 행이 없으면 마지막 기록) + 스캔 기록 5년·변경분 1년 [가정]이다.
-- HELD는 분쟁·수사 보전 표시가 있거나, 취소 처리가 끝나지 않은 티켓이 있거나, CS에 넘기지 못한 부정 의심·판단 불가 건이 있는 회차다
CREATE FUNCTION public.peaket_scan_partition_events(p_partition text)
RETURNS TABLE (event_id uuid, state text, row_count bigint)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $peaket$
DECLARE
  v_scan boolean := p_partition LIKE 'scan\_event\_%';
BEGIN
  IF (p_partition ~ '^(scan_event|scanner_change)_(p[0-9]{6}|default)$') IS NOT TRUE THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = '입장 기록의 파티션 이름이 아니다';
  END IF;
  RETURN QUERY EXECUTE format(
    'SELECT e.event_id, CASE
         WHEN (coalesce(c.closed_at, e.last_at) AT TIME ZONE ''Asia/Seoul'' + $1) > now() AT TIME ZONE ''Asia/Seoul'' THEN ''KEEP''
         WHEN EXISTS (SELECT 1 FROM public.entry_record_hold h WHERE h.event_id = e.event_id)
           OR EXISTS (SELECT 1 FROM public.ticket t WHERE t.event_id = e.event_id AND t.status = ''CANCEL_REQUESTED'')
           OR EXISTS (SELECT 1 FROM public.gate_flag f WHERE f.event_id = e.event_id AND f.case_opened_at IS NULL AND f.status IN (''SUSPECT'', ''UNDETERMINED'')) THEN ''HELD''
         ELSE ''EXPIRED'' END, e.n
     FROM (SELECT s.event_id, max(s.%I) AS last_at, count(*) AS n FROM ONLY public.%I s GROUP BY s.event_id) e
     LEFT JOIN public.entry_close c ON c.event_id = e.event_id',
    CASE WHEN v_scan THEN 'received_at' ELSE 'created_at' END, p_partition)
  USING CASE WHEN v_scan THEN interval '5 years' ELSE interval '1 year' END;
END;
$peaket$;
--> statement-breakpoint
-- 달 파티션을 떼어 지운다. 지울 수 없는 회차가 하나라도 있으면 지우지 않는다(blocked). 부르는 쪽의 판단을 믿지 않고 잠근 뒤 여기서 다시 본다
CREATE FUNCTION public.peaket_scan_partition_drop(p_parent text, p_start date)
RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET lock_timeout = '300ms'
AS $peaket$
DECLARE
  v_name text;
  v_parent oid;
  v_found record;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION USING ERRCODE = '25000', MESSAGE = '파티션 함수는 READ COMMITTED 트랜잭션에서만 부른다';
  END IF;
  IF (p_parent IN ('scan_event', 'scanner_change')) IS NOT TRUE THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = '파티션을 지울 수 있는 표가 아니다';
  END IF;
  IF (p_start BETWEEN date '2020-01-01' AND (now() AT TIME ZONE 'Asia/Seoul')::date) IS NOT TRUE OR extract(day FROM p_start) <> 1 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = '파티션을 지울 수 있는 날짜가 아니다';
  END IF;
  -- 회차를 만든 달이 기한보다 가까우면 그 안의 회차도 모두 기한 안이다
  IF (p_start::timestamp + interval '1 month') + (CASE p_parent WHEN 'scan_event' THEN interval '5 years' ELSE interval '1 year' END) > now() AT TIME ZONE 'Asia/Seoul' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = '아직 보존 기간이 지나지 않았다';
  END IF;
  v_name := p_parent || '_p' || to_char(p_start::timestamp, 'YYYYMM');
  v_parent := format('public.%I', p_parent)::regclass;
  SELECT c.relkind AS kind, i.inhparent AS parent, coalesce(i.inhdetachpending, false) AS detaching INTO v_found
  FROM pg_class c LEFT JOIN pg_inherits i ON i.inhrelid = c.oid
  WHERE c.relnamespace = 'public'::regnamespace AND c.relname = v_name;
  IF NOT FOUND THEN
    RETURN 'missing';
  END IF;
  IF v_found.kind <> 'r' OR v_found.parent IS DISTINCT FROM v_parent OR v_found.detaching THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = format('이 부모에 붙은 파티션이 아니다: %s', v_name);
  END IF;
  -- 오래 걸릴 수 있는 훑기를 부모를 막기 전에 한 번 한다
  IF EXISTS (SELECT 1 FROM public.peaket_scan_partition_events(v_name) r WHERE r.state <> 'EXPIRED') THEN
    RETURN 'blocked';
  END IF;
  -- 쓰기만 먼저 막고 다시 본다. 읽기까지 막는 잠금은 떼는 순간에만 건다
  EXECUTE format('LOCK TABLE ONLY public.%I IN SHARE ROW EXCLUSIVE MODE', v_name);
  IF EXISTS (SELECT 1 FROM public.peaket_scan_partition_events(v_name) r WHERE r.state <> 'EXPIRED') THEN
    RETURN 'blocked';
  END IF;
  EXECUTE format('ALTER TABLE public.%I DETACH PARTITION public.%I', p_parent, v_name);
  EXECUTE format('DROP TABLE public.%I', v_name);
  RETURN 'dropped';
END;
$peaket$;
--> statement-breakpoint
-- 만들기와 같은 트랜잭션에서 거둔다. 새 함수는 모두에게 실행이 열려 있다
REVOKE ALL ON FUNCTION public.peaket_scan_partition_attach(text, date), public.peaket_scan_partition_events(text), public.peaket_scan_partition_drop(text, date) FROM PUBLIC;
