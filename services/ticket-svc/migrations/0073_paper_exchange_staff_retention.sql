-- 종이 교환 기록 속 스태프 계정 ID를 회차가 끝난 뒤 1년에 비운다(ADR-0719 결정 10, docs/data.md §6). 스캔 기록의 칸(0070)과 같은 방식이다.
-- 바꾼 시각·기기·표·한 일은 남는다. 앱 역할은 여전히 더하기만 하고, 정비 역할은 함수로 이 칸만 비운다.
ALTER TABLE paper_exchange_log ALTER COLUMN staff_account_id DROP NOT NULL;
--> statement-breakpoint
-- 비울 회차. 기한의 시작과 남길 조건은 peaket_scan_staff_due(0070)와 같다. 아무도 찍지 않은 회차는 마지막 교환 기록부터 센다
CREATE FUNCTION public.peaket_paper_exchange_staff_due()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $peaket$
  SELECT e.event_id
  FROM (SELECT p.event_id, max(p.created_at) AS last_logged_at FROM public.paper_exchange_log p GROUP BY p.event_id HAVING bool_or(p.staff_account_id IS NOT NULL)) e
  LEFT JOIN public.entry_close c ON c.event_id = e.event_id
  WHERE coalesce(c.closed_at, (SELECT max(l.received_at) FROM public.scan_event l WHERE l.event_id = e.event_id), e.last_logged_at) AT TIME ZONE 'Asia/Seoul' + interval '1 year' <= now() AT TIME ZONE 'Asia/Seoul'
    AND NOT EXISTS (SELECT 1 FROM public.entry_record_hold h WHERE h.event_id = e.event_id)
    AND NOT EXISTS (SELECT 1 FROM public.ticket t WHERE t.event_id = e.event_id AND t.status = 'CANCEL_REQUESTED')
    AND NOT EXISTS (SELECT 1 FROM public.gate_flag f WHERE f.event_id = e.event_id AND f.case_opened_at IS NULL AND f.status IN ('SUSPECT', 'UNDETERMINED'))
$peaket$;
--> statement-breakpoint
-- 부르는 쪽의 판단을 믿지 않는다: 지금도 비울 때가 된 회차만 비운다. 비운 행마다 회차 ID를 한 줄씩 돌려준다
CREATE FUNCTION public.peaket_paper_exchange_staff_clear(p_events uuid[])
RETURNS SETOF uuid
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $peaket$
  UPDATE public.paper_exchange_log p SET staff_account_id = NULL
  WHERE p.event_id = ANY (p_events) AND p.staff_account_id IS NOT NULL AND p.event_id IN (SELECT public.peaket_paper_exchange_staff_due())
  RETURNING p.event_id
$peaket$;
--> statement-breakpoint
-- 만들기와 같은 트랜잭션에서 거둔다. 새 함수는 모두에게 실행이 열려 있다
REVOKE ALL ON FUNCTION public.peaket_paper_exchange_staff_due(), public.peaket_paper_exchange_staff_clear(uuid[]) FROM PUBLIC;
--> statement-breakpoint
-- 파기 기록의 허용 대상에 하나를 더한다. 0070과 '허용 대상' 부분만 다르다(tools/ci/erasure-record-function.test.mjs)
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
    ('paper-exchange-staff', 'ROW', '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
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
