-- 파기한 증거 묶음의 행·내보내기 기록·관리 연속성 기록을 부정 예매 사건과 함께 3년 뒤 지운다(소유자 결정 D25-12, docs/data.md §6, FR-044, ADR-0173 결정 7, WAVE2-erasure-2026-12-25).
-- 파일이 아직 있는 묶음(분쟁·수사 보전 포함)이 하나라도 있으면 사건을 통째로 남긴다. 감사 사슬(audit_chain)은 그대로다. 함수의 실행 권한은 0091이 준 것 그대로다.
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
-- 관리 연속성 기록은 여전히 고칠 수 없다. 지우기는 표 주인의 권한으로 도는 사건 파기 함수가, 파일을 이미 파기한 묶음에만 한다
CREATE OR REPLACE FUNCTION evidence_custody_log_no_update_fn() RETURNS trigger LANGUAGE plpgsql AS $peaket$
BEGIN
  IF TG_OP = 'DELETE' AND current_user = (SELECT pg_catalog.pg_get_userbyid(c.relowner) FROM pg_catalog.pg_class c WHERE c.oid = TG_RELID)
    AND EXISTS (SELECT 1 FROM public.evidence_bundle b WHERE b.id = OLD.bundle_id AND b.status = 'DISPOSED' AND public.peaket_fraud_case_purgeable(b.case_id)) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'evidence_custody_log는 고치거나 지울 수 없습니다';
END;
$peaket$;
--> statement-breakpoint
-- 사건·묶음·관리 기록을 한 트랜잭션에서 지운다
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
  DELETE FROM public.evidence_custody_log l USING public.evidence_bundle b WHERE l.bundle_id = b.id AND b.case_id = ANY (v_ids);
  DELETE FROM public.evidence_export x USING public.evidence_bundle b WHERE x.bundle_id = b.id AND b.case_id = ANY (v_ids);
  DELETE FROM public.evidence_bundle b WHERE b.case_id = ANY (v_ids);
  DELETE FROM public.fraud_case_event e WHERE e.case_id = ANY (v_ids);
  DELETE FROM public.fraud_graph_node n WHERE n.case_id = ANY (v_ids);
  DELETE FROM public.fraud_case c WHERE c.id = ANY (v_ids);
  DELETE FROM public.fraud_cluster_member m WHERE m.cluster_id = ANY (v_clusters);
  DELETE FROM public.fraud_cluster k WHERE k.id = ANY (v_clusters);
  RETURN QUERY SELECT unnest(v_ids);
END;
$peaket$;
--> statement-breakpoint
-- 0015의 기본 권한이 앱 역할에 새 표의 고치기·지우기를 줘서, 앱이 내보내기 기록을 지울 수 있었다. 앱은 넣고 읽기만 하고 묶음은 상태만 고친다
REVOKE UPDATE, DELETE, TRUNCATE ON "evidence_custody_log", "evidence_export" FROM ops_app;
--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON "evidence_bundle" FROM ops_app;
