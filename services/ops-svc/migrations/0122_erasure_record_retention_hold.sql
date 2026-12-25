-- 파기 기록 함수의 허용 대상에 끝난 보전 표시(retention-hold)를 더한다(ADR-0555, ADR-0586, 0120).
-- 함수는 통째로 바뀌므로 0119의 여섯 대상을 모두 담고 한 줄을 더했다. 뒤에 이 함수를 또 바꾸는 이행도 일곱 줄을 모두 담는다(tools/ci/erasure-record-function.test.mjs가 본다).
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
    ('provision-ledger', 'ROW', '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
    ('submission-file', 'ROW', '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
    ('fraud-case', 'ROW', '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
    ('booking-restriction', 'ROW', '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
    ('agency-original', 'ROW', '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
    ('request-subject', 'ROW', '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
    ('retention-hold', 'ROW', '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
    -- 허용 대상 끝
  ) AS a(target, kind, shape)
  WHERE a.target = p_record ->> 'target';
  IF NOT FOUND OR p_record ->> 'service' IS DISTINCT FROM 'ops-svc' OR p_record ->> 'basis' IS DISTINCT FROM 'RETENTION_EXPIRED' OR p_record ->> 'refKind' IS DISTINCT FROM v_kind THEN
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
  VALUES (p_id, 'audit.data-erased', 'ops-svc:' || (p_record ->> 'target'), convert_to(p_record::text, 'UTF8'), p_headers);
END;
$peaket$;
--> statement-breakpoint
-- 만들기와 같은 트랜잭션에서 거둔다. 새 함수는 모두에게 실행이 열려 있다
REVOKE ALL ON FUNCTION public.peaket_erasure_record(uuid, jsonb, jsonb) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.peaket_erasure_record(uuid, jsonb, jsonb) TO ops_audit_purge;
