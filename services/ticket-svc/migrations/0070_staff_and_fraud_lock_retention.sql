-- 스캔 기록 속 스태프 계정 ID를 회차가 끝난 뒤 1년에 비우고, 끝난 부정 예매 양도 잠금을 지운다(ADR-0051, ADR-0173, docs/data.md §6).
-- 정비 역할은 스태프 계정 ID를 읽지 못한다. 비울 회차를 고르는 일과 비우는 일을 표 주인의 함수로만 한다(ADR-0588과 같은 방식).
-- 정비가 비울 회차를 찾는 인덱스. 비운 행은 빠지므로 1년 치만 남는다.
-- 운영에 나가기 전이라 파티션 부모에 바로 만든다. 운영 뒤에는 파티션마다 CONCURRENTLY로 따로 만든다(docs/devops.md §7.2)
CREATE INDEX IF NOT EXISTS scan_event_staff_idx ON scan_event (event_id) WHERE staff_account_id IS NOT NULL;
--> statement-breakpoint
-- 비울 회차. 기한의 시작과 남길 조건은 peaket_scan_partition_events(0041)와 같고 기간만 1년이다
CREATE FUNCTION public.peaket_scan_staff_due()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $peaket$
  SELECT e.event_id
  FROM (SELECT DISTINCT s.event_id FROM public.scan_event s WHERE s.staff_account_id IS NOT NULL) e
  LEFT JOIN public.entry_close c ON c.event_id = e.event_id
  WHERE coalesce(c.closed_at, (SELECT max(l.received_at) FROM public.scan_event l WHERE l.event_id = e.event_id)) AT TIME ZONE 'Asia/Seoul' + interval '1 year' <= now() AT TIME ZONE 'Asia/Seoul'
    AND NOT EXISTS (SELECT 1 FROM public.entry_record_hold h WHERE h.event_id = e.event_id)
    AND NOT EXISTS (SELECT 1 FROM public.ticket t WHERE t.event_id = e.event_id AND t.status = 'CANCEL_REQUESTED')
    AND NOT EXISTS (SELECT 1 FROM public.gate_flag f WHERE f.event_id = e.event_id AND f.case_opened_at IS NULL AND f.status IN ('SUSPECT', 'UNDETERMINED'))
$peaket$;
--> statement-breakpoint
-- 부르는 쪽의 판단을 믿지 않는다: 지금도 비울 때가 된 회차만 비운다. 비운 행마다 회차 ID를 한 줄씩 돌려준다
CREATE FUNCTION public.peaket_scan_staff_clear(p_events uuid[])
RETURNS SETOF uuid
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $peaket$
  UPDATE public.scan_event s SET staff_account_id = NULL
  WHERE s.event_id = ANY (p_events) AND s.staff_account_id IS NOT NULL AND s.event_id IN (SELECT public.peaket_scan_staff_due())
  RETURNING s.event_id
$peaket$;
--> statement-breakpoint
-- 만들기와 같은 트랜잭션에서 거둔다. 새 함수는 모두에게 실행이 열려 있다
REVOKE ALL ON FUNCTION public.peaket_scan_staff_due(), public.peaket_scan_staff_clear(uuid[]) FROM PUBLIC;
--> statement-breakpoint
-- 파기 기록의 허용 대상에 둘을 더한다. 0042와 '허용 대상' 부분만 다르다(tools/ci/erasure-record-function.test.mjs)
CREATE OR REPLACE FUNCTION public.peaket_erasure_record(p_id uuid, p_record jsonb, p_headers jsonb)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $peaket$
DECLARE
  v_kind text;
  v_shape text;
  v_uuid constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
BEGIN
  IF p_id IS NULL OR jsonb_typeof(p_record) IS DISTINCT FROM 'object' OR jsonb_typeof(p_headers) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = '파기 기록의 꼴이 틀렸다';
  END IF;
  IF (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(p_record) AS k) IS DISTINCT FROM ARRAY['basis', 'erasedAt', 'eventKey', 'refKind', 'refs', 'service', 'tables', 'target'] THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = '파기 기록의 칸이 다르다';
  END IF;

  SELECT a.kind, a.shape INTO v_kind, v_shape
  FROM (VALUES
    -- 허용 대상 시작(대상, ID 종류, ID 꼴)
    ('fraud-transfer-lock', 'ROW', '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
    ('scan-event', 'PARTITION', '^scan_event_p[0-9]{6}$'),
    ('scan-event-rows', 'ROW', '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
    ('scan-event-staff', 'ROW', '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
    ('scanner-change', 'PARTITION', '^scanner_change_p[0-9]{6}$'),
    ('scanner-change-rows', 'ROW', '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
    -- 허용 대상 끝
  ) AS a(target, kind, shape)
  WHERE a.target = p_record ->> 'target';
  IF NOT FOUND OR p_record ->> 'service' IS DISTINCT FROM 'ticket-svc' OR p_record ->> 'basis' IS DISTINCT FROM 'RETENTION_EXPIRED' OR p_record ->> 'refKind' IS DISTINCT FROM v_kind THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = '정비가 적을 수 있는 파기 기록이 아니다';
  END IF;

  -- 오류 글에 받은 값을 싣지 않는다(ID가 들 수 있다)
  IF jsonb_typeof(p_record -> 'refs') IS DISTINCT FROM 'array' OR jsonb_array_length(p_record -> 'refs') NOT BETWEEN 1 AND 1000
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_record -> 'refs') AS r(v) WHERE jsonb_typeof(r.v) <> 'string' OR (r.v #>> '{}') !~ v_shape)
    OR coalesce(p_record ->> 'eventKey', '') !~ v_uuid
    OR coalesce(p_record ->> 'erasedAt', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$'
    OR jsonb_typeof(p_record -> 'tables') IS DISTINCT FROM 'array' OR jsonb_array_length(p_record -> 'tables') NOT BETWEEN 1 AND 20
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_record -> 'tables') AS t(v)
      WHERE jsonb_typeof(t.v) <> 'object' OR coalesce(t.v ->> 'table', '') !~ '^[a-z_][a-z0-9_.]{0,80}$' OR coalesce(t.v ->> 'method', '') NOT IN ('DELETE', 'CLEAR', 'DROP_PARTITION'))
    OR EXISTS (SELECT 1 FROM jsonb_each(p_headers) AS h(k, v) WHERE h.k NOT IN ('traceparent', 'tracestate', 'baggage') OR jsonb_typeof(h.v) <> 'string') THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = '파기 기록의 값이 꼴에 맞지 않는다';
  END IF;

  INSERT INTO public.outbox (id, topic, msg_key, payload, headers)
  VALUES (p_id, 'audit.data-erased', 'ticket-svc:' || (p_record ->> 'target'), convert_to(p_record::text, 'UTF8'), p_headers);
END;
$peaket$;
