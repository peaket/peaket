-- 같은 취소의 '환급 실패'와 '공제 차액'을 한 건으로 합치지 않는다(소유자 결정 D25-8 라6, docs/features/transfer-refund.md §7.1).
-- 공제 차액(REFUND_FAILED의 DEDUCTION_GAP)을 열린 건 유일 인덱스에서 뺀다. 중복은 cs_case_request.event_key(취소마다 하나)가 막는다(0033의 조정 제안과 같은 방법).
-- 인덱스 조건이 바뀌면 ON CONFLICT를 쓰는 함수도 같은 조건으로 다시 만들어야 한다(0034).
DROP INDEX IF EXISTS cs_case_open_key;
CREATE UNIQUE INDEX IF NOT EXISTS cs_case_open_key ON cs_case (kind, target_ref)
  WHERE status <> 'RESOLVED' AND kind <> 'SETTLEMENT_ADJUSTMENT_SUGGESTED' AND category <> 'DEDUCTION_GAP';
CREATE OR REPLACE FUNCTION ops_open_cs_case(p_case_id uuid, p_request_id uuid, p_created_at timestamptz, p_result_due_at timestamptz DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_case_id uuid;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.event_cancellation_request r
     WHERE r.request_id = p_request_id AND r.promoter_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  ) THEN
    RAISE EXCEPTION 'ops_open_cs_case: 그 테넌트의 회차 취소 요청이 아니다' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.cs_case (id, kind, target_ref, status, category, result_due_at, created_at, updated_at)
  VALUES (p_case_id, 'JUDGEMENT_PENDING', p_request_id::text, 'OPEN', 'EVENT_CANCELLATION', p_result_due_at, p_created_at, p_created_at)
  ON CONFLICT (kind, target_ref) WHERE status <> 'RESOLVED' AND kind <> 'SETTLEMENT_ADJUSTMENT_SUGGESTED' AND category <> 'DEDUCTION_GAP' DO NOTHING;
  SELECT c.id INTO v_case_id FROM public.cs_case c
   WHERE c.kind = 'JUDGEMENT_PENDING' AND c.target_ref = p_request_id::text AND c.status <> 'RESOLVED'
   ORDER BY c.created_at LIMIT 1;
  IF v_case_id IS NOT NULL THEN
    INSERT INTO public.cs_case_request (event_key, case_id, kind, received_at)
    VALUES ('judgement-pending:' || p_request_id::text, v_case_id, 'JUDGEMENT_PENDING', p_created_at)
    ON CONFLICT (event_key) DO NOTHING;
  END IF;
END
$$;
REVOKE ALL ON FUNCTION ops_open_cs_case(uuid, uuid, timestamptz, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ops_open_cs_case(uuid, uuid, timestamptz, timestamptz) TO ops_partner;
