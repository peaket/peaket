-- 부정 예매 사건 기록과 예매 제한 기록의 보존 끝 파기(docs/data.md §6, FR-044, ADR-0173 결정 7, ADR-0089, ADR-0555, FEAT-retention-jobs-3-2026-12-25).
-- 사건은 닫힌 뒤 3년, 제한은 끝나거나 풀린 뒤 3년이다. 진행 중이거나 증거 묶음이 아직 파기되지 않은 것(분쟁·수사 보전 포함)은 남긴다.
-- 감사 사슬(audit_chain)은 건드리지 않는다.
-- 제한을 일찍 풀면 ends_at은 처음 정한 끝이라 푼 때를 따로 적는다. 비어 있으면 ends_at으로 센다.
ALTER TABLE "booking_restriction" ADD COLUMN IF NOT EXISTS "ended_at" timestamp with time zone;
--> statement-breakpoint
-- 파기한 증거 묶음의 행과 관리 연속성 기록은 사건보다 오래 남는다(지울 수 없는 해시 사슬이다). 그래서 외래 키를 떼고 사건 ID만 둔다.
ALTER TABLE "evidence_bundle" DROP CONSTRAINT IF EXISTS "evidence_bundle_case_id_fkey";
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "fraud_case_closed_idx" ON "fraud_case" ("closed_at", "id") WHERE "closed_at" IS NOT NULL;
--> statement-breakpoint
-- 지워도 되는 사건: 닫힌 때와 마지막 이의 판단 가운데 늦은 때부터 3년이 지났고, 남은 증거 묶음·열린 승인·기다리는 이의·효력 있는 제한이 없다
CREATE OR REPLACE FUNCTION public.peaket_fraud_case_purgeable(p_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = pg_catalog, pg_temp
AS $peaket$
  SELECT EXISTS (
    SELECT 1 FROM public.fraud_case c
    WHERE c.id = p_id AND c.status IN ('ACTIONED', 'CLEARED', 'REVERSED') AND c.closed_at IS NOT NULL
      AND (greatest(c.closed_at, (SELECT max(m.objection_decided_at) FROM public.fraud_cluster_member m WHERE m.cluster_id = c.cluster_id)) AT TIME ZONE 'UTC' + interval '3 years') AT TIME ZONE 'UTC' <= now()
      AND NOT EXISTS (SELECT 1 FROM public.fraud_cluster_member m WHERE m.cluster_id = c.cluster_id AND m.objection_result = 'SUBMITTED')
      AND NOT EXISTS (SELECT 1 FROM public.evidence_bundle b WHERE b.case_id = c.id AND b.status <> 'DISPOSED')
      AND NOT EXISTS (SELECT 1 FROM public.approval_request a WHERE a.kind = 'FRAUD_ACTION' AND a.target_ref = c.id::text AND a.status IN ('PENDING_APPROVAL', 'EXECUTING', 'FAILED'))
      AND NOT EXISTS (SELECT 1 FROM public.booking_restriction r WHERE r.fraud_case_id = c.id AND r.status = 'ACTIVE' AND r.ends_at > now()))
$peaket$;
--> statement-breakpoint
-- 사건 이력은 여전히 덧붙이기만 한다. 고치기는 늘 막고, 지우기는 표 주인의 권한으로 도는 아래 함수가 위 조건을 채운 사건에만 한다
CREATE OR REPLACE FUNCTION fraud_case_event_append_only() RETURNS trigger LANGUAGE plpgsql AS $peaket$
BEGIN
  IF TG_OP = 'DELETE' AND current_user = (SELECT pg_catalog.pg_get_userbyid(c.relowner) FROM pg_catalog.pg_class c WHERE c.oid = TG_RELID)
    AND public.peaket_fraud_case_purgeable(OLD.case_id) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'fraud_case_event is append-only';
END;
$peaket$;
--> statement-breakpoint
-- 지울 사건을 골라 잠근다. 한 번에 1,000건까지다
CREATE OR REPLACE FUNCTION public.peaket_fraud_case_due(p_limit integer)
RETURNS SETOF uuid
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $peaket$
  SELECT c.id FROM public.fraud_case c
  WHERE c.closed_at <= now() - interval '1095 days' AND public.peaket_fraud_case_purgeable(c.id)
  ORDER BY c.closed_at, c.id LIMIT greatest(0, least(p_limit, 1000)) FOR UPDATE SKIP LOCKED
$peaket$;
--> statement-breakpoint
-- 사건 하나의 이력·연결 그래프 점·묶음 계정·묶음을 함께 지우고 지운 사건 ID를 돌려준다. 조건은 부르는 쪽을 믿지 않고 다시 본다
CREATE OR REPLACE FUNCTION public.peaket_fraud_case_purge(p_ids uuid[])
RETURNS SETOF uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $peaket$
DECLARE
  v_ids uuid[];
  v_clusters uuid[];
BEGIN
  IF coalesce(cardinality(p_ids), 0) > 1000 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = '한 번에 지울 수 있는 사건은 1,000건까지다';
  END IF;
  PERFORM 1 FROM public.fraud_case c WHERE c.id = ANY (p_ids) ORDER BY c.id FOR UPDATE;
  SELECT array_agg(c.id), array_agg(c.cluster_id) INTO v_ids, v_clusters
  FROM public.fraud_case c WHERE c.id = ANY (p_ids) AND public.peaket_fraud_case_purgeable(c.id);
  IF v_ids IS NULL THEN
    RETURN;
  END IF;
  DELETE FROM public.fraud_case_event e WHERE e.case_id = ANY (v_ids);
  DELETE FROM public.fraud_graph_node n WHERE n.case_id = ANY (v_ids);
  DELETE FROM public.fraud_case c WHERE c.id = ANY (v_ids);
  DELETE FROM public.fraud_cluster_member m WHERE m.cluster_id = ANY (v_clusters);
  DELETE FROM public.fraud_cluster k WHERE k.id = ANY (v_clusters);
  RETURN QUERY SELECT unnest(v_ids);
END;
$peaket$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.peaket_fraud_case_purgeable(uuid), public.peaket_fraud_case_due(integer), public.peaket_fraud_case_purge(uuid[]) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.peaket_fraud_case_due(integer), public.peaket_fraud_case_purge(uuid[]) TO ops_maintenance;
--> statement-breakpoint
-- 예매 제한과, 남은 제한이 없는 계정의 보낼 사본. 고치기는 주지 않는다
GRANT SELECT ("id", "account_id", "fraud_case_id", "ends_at", "ended_at"), DELETE ON "booking_restriction" TO ops_maintenance;
--> statement-breakpoint
GRANT SELECT ("account_id", "restriction_id", "state"), DELETE ON "booking_restriction_dispatch" TO ops_maintenance;
--> statement-breakpoint
GRANT SELECT ("case_id", "status") ON "evidence_bundle" TO ops_maintenance;
--> statement-breakpoint
-- 조사 저장소(ClickHouse) 파기 작업의 로그인 역할. ops_purge_writer(0079)로 바꿔 파기 기록을 넣기만 한다(0056의 로그인 역할과 같은 방식)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ops_purge_writer_login') THEN
    CREATE ROLE ops_purge_writer_login LOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ops_purge_writer_login' AND (rolsuper OR rolbypassrls)) THEN
    RAISE EXCEPTION 'ops_purge_writer_login 역할은 SUPERUSER·BYPASSRLS가 없어야 한다';
  END IF;
END
$$;
--> statement-breakpoint
GRANT ops_purge_writer TO ops_purge_writer_login WITH INHERIT FALSE, SET TRUE;
--> statement-breakpoint
-- 파기 기록 함수(0090)의 허용 대상에 둘을 더한다. 나머지는 그대로다(tools/ci/erasure-record-function.test.mjs가 견준다)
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
    ('fraud-case', 'ROW', '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
    ('booking-restriction', 'ROW', '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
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
GRANT EXECUTE ON FUNCTION public.peaket_erasure_record(uuid, jsonb, jsonb) TO ops_maintenance;
