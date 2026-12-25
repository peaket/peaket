-- 후기를 가린 조치 기록(takedown_action)의 3년 보존 끝 파기(docs/data.md §2 '후기 파기'·§6, FR-044, ADR-0555, FEAT-retention-jobs-3-2026-12-25).
-- 정비 역할만 지운다. 본문 지문(content_fingerprint)은 읽지 못한다.
GRANT SELECT ("id", "review_id", "hidden_at"), DELETE ON "takedown_action" TO core_maintenance;
--> statement-breakpoint
CREATE INDEX "takedown_action_hidden_idx" ON "takedown_action" USING btree ("hidden_at", "id");
--> statement-breakpoint
-- 파기 기록 함수(0113)의 허용 대상에 하나를 더한다. 나머지는 그대로다(tools/ci/erasure-record-function.test.mjs가 견준다)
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
    ('content-report', 'ROW', '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
    ('inquiry', 'ROW', '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
    ('notification-delivery', 'PARTITION', '^notification_delivery_p[0-9]{6}$'),
    ('fraud-appeal-notice', 'ROW', '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
    ('takedown-action', 'ROW', '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
    -- 허용 대상 끝
  ) AS a(target, kind, shape)
  WHERE a.target = p_record ->> 'target';
  IF NOT FOUND OR p_record ->> 'service' IS DISTINCT FROM 'core-svc' OR p_record ->> 'basis' IS DISTINCT FROM 'RETENTION_EXPIRED' OR p_record ->> 'refKind' IS DISTINCT FROM v_kind THEN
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
  VALUES (p_id, 'audit.data-erased', 'core-svc:' || (p_record ->> 'target'), convert_to(p_record::text, 'UTF8'), p_headers);
END;
$peaket$;
