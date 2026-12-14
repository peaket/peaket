-- 정비 역할의 파티션 함수 둘(F-09-2, BAS-060, docs/data.md §2 '정비 역할의 파티션 함수', ADR-0458).
-- 파티션을 붙이고 떼고 지우는 일은 표 주인만 할 수 있다. 정비 역할은 주인의 권한으로 도는 이 함수들만 부르고, 표 이름과 날짜만 넘긴다.
-- 실행 권한은 여기서 PUBLIC에서 거두고 정비 역할에는 db/roles.sql이 준다(역할이 이 파일보다 뒤에 생기는 DB가 있다).
-- 서비스 여섯과 템플릿의 파일은 '허용 표' 부분만 다르고 나머지 글자가 같다(tools/ci/partition-functions.test.mjs). 하나를 고치면 일곱을 함께 고친다.
CREATE FUNCTION public.peaket_partition_attach(p_parent text, p_start date)
RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET lock_timeout = '2s'
AS $peaket$
DECLARE
  v_today date := (now() AT TIME ZONE 'Asia/Seoul')::date;
  v_unit text;
  v_key text;
  v_first date;
  v_last date;
  v_end date;
  v_name text;
  v_from text;
  v_to text;
  v_parent oid;
  v_parent_owner oid;
  v_found record;
BEGIN
  -- 더 높은 격리 수준에서는 잠근 뒤에도 옛 화면을 읽는다
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION USING ERRCODE = '25000', MESSAGE = '파티션 함수는 READ COMMITTED 트랜잭션에서만 부른다';
  END IF;

  SELECT a.unit, a.key INTO v_unit, v_key
  FROM (VALUES
    -- 허용 표 시작(부모 표, 단위, 나누는 열의 종류)
    ('outbox', 'day', 'uuidv7'),
    ('notification_delivery', 'month', 'timestamptz')
    -- 허용 표 끝
  ) AS a(parent, unit, key)
  WHERE a.parent = p_parent;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = '파티션을 붙일 수 있는 표가 아니다';
  END IF;

  -- 일은 어제부터 14일 뒤까지, 월은 지난달부터 6개월 뒤까지 [가정]. 이 검사를 지나기 전에는 p_start로 셈하거나 글을 만들지 않는다
  IF v_unit = 'day' THEN
    v_first := v_today - 1;
    v_last := v_today + 14;
  ELSE
    v_first := (date_trunc('month', v_today::timestamp) - interval '1 month')::date;
    v_last := (date_trunc('month', v_today::timestamp) + interval '6 months')::date;
  END IF;
  IF (p_start BETWEEN v_first AND v_last) IS NOT TRUE THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = '파티션을 붙일 수 있는 날짜 범위가 아니다';
  END IF;
  IF v_unit = 'month' AND extract(day FROM p_start) <> 1 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = '월 파티션은 1일에 시작한다';
  END IF;

  -- 이름과 경계. 부른 세션의 TimeZone·DateStyle에 기대지 않게 시간대 없는 값에서 글을 만든다
  v_end := CASE v_unit WHEN 'day' THEN p_start + 1 ELSE (p_start::timestamp + interval '1 month')::date END;
  v_name := p_parent || '_p' || to_char(p_start::timestamp, CASE v_unit WHEN 'day' THEN 'YYYYMMDD' ELSE 'YYYYMM' END);
  IF v_key = 'uuidv7' THEN
    -- 앞 48비트가 한국 시각 0시의 유닉스 밀리초, 나머지는 0(packages/platform의 uuidLowerBound와 같다)
    v_from := (lpad(to_hex((extract(epoch FROM p_start::timestamp AT TIME ZONE 'Asia/Seoul') * 1000)::bigint), 12, '0') || repeat('0', 20))::uuid::text;
    v_to := (lpad(to_hex((extract(epoch FROM v_end::timestamp AT TIME ZONE 'Asia/Seoul') * 1000)::bigint), 12, '0') || repeat('0', 20))::uuid::text;
  ELSE
    v_from := to_char(p_start::timestamp, 'YYYY-MM-DD') || 'T00:00:00+09:00';
    v_to := to_char(v_end::timestamp, 'YYYY-MM-DD') || 'T00:00:00+09:00';
  END IF;

  -- 만들기끼리 줄을 세운다. 부모의 읽기·쓰기는 막지 않는다
  EXECUTE format('LOCK TABLE ONLY public.%I IN SHARE UPDATE EXCLUSIVE MODE', p_parent);
  v_parent := format('public.%I', p_parent)::regclass;
  SELECT c.relowner INTO v_parent_owner FROM pg_class c WHERE c.oid = v_parent;

  SELECT c.relkind AS kind, c.relowner AS owner, i.inhparent AS parent, coalesce(i.inhdetachpending, false) AS detaching INTO v_found
  FROM pg_class c LEFT JOIN pg_inherits i ON i.inhrelid = c.oid
  WHERE c.relnamespace = 'public'::regnamespace AND c.relname = v_name;
  IF FOUND THEN
    IF v_found.kind <> 'r' OR v_found.owner <> v_parent_owner OR coalesce(v_found.parent <> v_parent, false) OR v_found.detaching THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = format('같은 이름의 다른 표가 있거나 떼는 중이다: %s', v_name);
    END IF;
    IF v_found.parent IS NOT NULL THEN
      RETURN 'exists';
    END IF;
    -- 만들다 만 떨어진 표는 그대로 붙인다
  ELSE
    EXECUTE format('CREATE TABLE public.%I (LIKE public.%I INCLUDING DEFAULTS INCLUDING CONSTRAINTS)', v_name, p_parent);
  END IF;
  EXECUTE format('ALTER TABLE public.%I ATTACH PARTITION public.%I FOR VALUES FROM (%L) TO (%L)', p_parent, v_name, v_from, v_to);
  RETURN 'created';
END;
$peaket$;

CREATE FUNCTION public.peaket_partition_drop(p_parent text, p_start date)
RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET lock_timeout = '300ms'
AS $peaket$
DECLARE
  v_today date := (now() AT TIME ZONE 'Asia/Seoul')::date;
  v_unit text;
  v_droppable boolean;
  v_end date;
  v_expired boolean;
  v_name text;
  v_parent oid;
  v_parent_owner oid;
  v_found record;
  v_before record;
  v_unsent boolean;
BEGIN
  -- 더 높은 격리 수준에서는 잠근 뒤에도 옛 화면을 읽어, 그 사이 커밋된 보내지 않은 행을 못 본다
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION USING ERRCODE = '25000', MESSAGE = '파티션 함수는 READ COMMITTED 트랜잭션에서만 부른다';
  END IF;

  SELECT a.unit, a.droppable INTO v_unit, v_droppable
  FROM (VALUES
    -- 허용 표 시작(부모 표, 단위, 지워도 되는가)
    ('outbox', 'day', true),
    ('notification_delivery', 'month', true)
    -- 허용 표 끝
  ) AS a(parent, unit, droppable)
  WHERE a.parent = p_parent;
  IF v_droppable IS NOT TRUE THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = '파티션을 지울 수 있는 표가 아니다';
  END IF;

  -- 기원전 날짜는 해를 글로 적으면 서기와 같은 이름이 되고, 무한대와 먼 미래는 셈이 넘친다. 이름·경계를 만들기 전에 거른다(2000-01-01 [가정])
  IF (p_start BETWEEN date '2000-01-01' AND v_today) IS NOT TRUE THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = '파티션을 지울 수 있는 날짜 범위가 아니다';
  END IF;
  IF v_unit = 'month' AND extract(day FROM p_start) <> 1 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = '월 파티션은 1일에 시작한다';
  END IF;

  -- 보존 기간: 일 파티션(Outbox)은 끝이 오늘 0시보다 3일 [가정] 앞, 월 파티션(발송 기록)은 끝이 지금보다 90일 앞.
  -- 90일은 시간으로 센다. 날로 세면 부른 세션 시간대의 서머타임에 흔들린다
  v_end := CASE v_unit WHEN 'day' THEN p_start + 1 ELSE (p_start::timestamp + interval '1 month')::date END;
  v_expired := CASE v_unit
    WHEN 'day' THEN v_end <= v_today - 3
    ELSE v_end::timestamp AT TIME ZONE 'Asia/Seoul' <= now() - interval '2160 hours'
  END;
  IF v_expired IS NOT TRUE THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = '아직 보존 기간이 지나지 않았다';
  END IF;
  v_name := p_parent || '_p' || to_char(p_start::timestamp, CASE v_unit WHEN 'day' THEN 'YYYYMMDD' ELSE 'YYYYMM' END);

  -- 같은 부모의 지우기끼리 줄을 세운다. 표를 잠그기 전이라 기다리는 동안 아무것도 쥐지 않는다(ADR-0458 결정 5). 1346458196은 글자 PART다
  v_parent := format('public.%I', p_parent)::regclass;
  SELECT c.relowner INTO v_parent_owner FROM pg_class c WHERE c.oid = v_parent;
  PERFORM pg_advisory_xact_lock((1346458196::bigint << 32) | v_parent::bigint);

  -- 표를 찾아 검사하고 읽기 잠금을 건 뒤 한 번 더 본다: 줄을 서는 사이 같은 이름이 다른 표로 바뀌었을 수 있다
  FOR v_pass IN 1..2 LOOP
    SELECT c.relkind AS kind, c.relowner AS owner, i.inhparent AS parent, coalesce(i.inhdetachpending, false) AS detaching INTO v_found
    FROM pg_class c LEFT JOIN pg_inherits i ON i.inhrelid = c.oid
    WHERE c.relnamespace = 'public'::regnamespace AND c.relname = v_name;
    IF NOT FOUND THEN
      RETURN 'missing';
    END IF;
    IF v_found.kind <> 'r' OR v_found.owner <> v_parent_owner OR coalesce(v_found.parent <> v_parent, false) THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = format('같은 이름의 다른 표가 있다: %s', v_name);
    END IF;
    IF v_pass = 1 THEN
      BEGIN
        EXECUTE format('LOCK TABLE ONLY public.%I IN ACCESS SHARE MODE', v_name);
      EXCEPTION
        -- 표가 없어진 것만 missing이다. 잠금 한도(55P03)까지 받으면 지우지 못한 것이 성공으로 보인다
        WHEN undefined_table THEN
          RETURN 'missing';
      END;
    END IF;
  END LOOP;

  -- 오래 걸릴 수 있는 훑기를 부모를 막기 전에 한 번 한다. 붙음·떼는 중·떨어짐 모두 같다
  IF p_parent = 'outbox' THEN
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM ONLY public.%I WHERE sent_at IS NULL)', v_name) INTO v_unsent;
    IF v_unsent THEN
      RETURN 'blocked';
    END IF;
  END IF;

  -- 부모는 처음부터 필요한 세기로 한 번만 잠근다. 약하게 잡고 올리면 Outbox를 만진 마이그레이션이 교착(40P01)으로 끝난다
  IF v_found.parent IS NOT NULL AND NOT v_found.detaching THEN
    EXECUTE format('LOCK TABLE ONLY public.%I IN ACCESS EXCLUSIVE MODE', p_parent);
  ELSE
    EXECUTE format('LOCK TABLE ONLY public.%I IN SHARE UPDATE EXCLUSIVE MODE', p_parent);
  END IF;
  EXECUTE format('LOCK TABLE ONLY public.%I IN ACCESS EXCLUSIVE MODE', v_name);

  -- 잠그는 동안 붙음 상태가 바뀌었으면 고른 잠금이 맞지 않는다
  v_before := v_found;
  SELECT c.relkind AS kind, c.relowner AS owner, i.inhparent AS parent, coalesce(i.inhdetachpending, false) AS detaching INTO v_found
  FROM pg_class c LEFT JOIN pg_inherits i ON i.inhrelid = c.oid
  WHERE c.relnamespace = 'public'::regnamespace AND c.relname = v_name;
  IF v_found IS DISTINCT FROM v_before THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = format('잠그는 동안 표의 상태가 바뀌었다: %s', v_name);
  END IF;

  -- 잠금을 기다리는 동안 커밋된 보내지 않은 행을 다시 본다
  IF p_parent = 'outbox' THEN
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM ONLY public.%I WHERE sent_at IS NULL)', v_name) INTO v_unsent;
    IF v_unsent THEN
      RETURN 'blocked';
    END IF;
  END IF;

  IF v_found.detaching THEN
    EXECUTE format('ALTER TABLE public.%I DETACH PARTITION public.%I FINALIZE', p_parent, v_name);
  ELSIF v_found.parent IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.%I DETACH PARTITION public.%I', p_parent, v_name);
  END IF;
  EXECUTE format('DROP TABLE public.%I', v_name);
  RETURN 'dropped';
END;
$peaket$;

-- 만들기와 같은 트랜잭션에서 거둔다. 새 함수는 모두에게 실행이 열려 있다
REVOKE ALL ON FUNCTION public.peaket_partition_attach(text, date) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.peaket_partition_drop(text, date) FROM PUBLIC;
