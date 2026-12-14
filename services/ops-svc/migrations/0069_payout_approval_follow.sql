-- F-06-3-s2b2 판 A(GAT-290, ADR-0465): 앱이 공용 승인 표만 쓰는 동안 옛 표 payout_approval을 데이터베이스가 따라 쓴다.
-- 함께 도는 v1.0.0 파드와 v1.0.0으로 되돌린 앱이 옛 표를 그대로 읽고 쓸 수 있다. 앱은 이 트리거가 없어도 옳게 돈다.
-- 정본: docs/data.md '지급 승인 공용 경로', docs/devops.md §7.1, docs/review/plans/F-06-3-s2b2.md §3.3.
-- 옛 표의 이름·칸·행은 바꾸지 않는다. 표를 지우는 일은 다음 판의 *_drop_payout_approval.sql이 한다.

-- v1.0.0이 옛 표 → 공용 표 차례로 잠그므로 같은 차례로 잡는다. 실행기는 잠금 시간 초과만 다시 시도하고 교착은 다시 시도하지 않는다.
LOCK TABLE payout_approval, approval_request, payout_batch_approval IN ACCESS EXCLUSIVE MODE;
--> statement-breakpoint
-- 옛 표의 CHECK만 지키던 것(빈 금액·음수·지급에 없는 상태)을 지급 종류에만 옮긴다.
ALTER TABLE approval_request ADD CONSTRAINT approval_request_payout_batch_check CHECK (
  kind <> 'PAYOUT_BATCH' OR (
    amount IS NOT NULL AND amount >= 0
    AND status IN ('PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'EXECUTING', 'DONE', 'FAILED', 'EXPIRED')
  )
) NOT VALID;
--> statement-breakpoint
ALTER TABLE approval_request VALIDATE CONSTRAINT approval_request_payout_batch_check;
--> statement-breakpoint
-- 앱은 approval_request를 먼저, payout_batch_approval을 나중에 쓴다. 그래서 뒤 표의 행이 바뀔 때 앞 표를 읽으면 두 표가 모두 새 값이다.
-- 바뀌지 않는 칸까지 열아홉 칸을 모두 맞춘다.
CREATE OR REPLACE FUNCTION payout_approval_follow() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO payout_approval (
    id, batch_id, pg, pg_store, payout_date, amount, statement_count, status, requester_id, requester_role,
    approver_id, reason_text, failure, created_at, updated_at, approved_at, executed_at, version, payee_digest
  )
  SELECT r.id, NEW.batch_id, NEW.pg, NEW.pg_store, NEW.payout_date, r.amount, NEW.statement_count, r.status,
         r.requested_by, r.requester_role, r.approver_id, r.reason_text, NEW.failure, r.created_at, r.updated_at,
         NEW.approved_at, NEW.executed_at, r.version, NEW.payee_digest
    FROM approval_request r
   WHERE r.id = NEW.approval_id AND r.kind = 'PAYOUT_BATCH'
  ON CONFLICT (id) DO UPDATE SET
    batch_id = EXCLUDED.batch_id, pg = EXCLUDED.pg, pg_store = EXCLUDED.pg_store, payout_date = EXCLUDED.payout_date,
    amount = EXCLUDED.amount, statement_count = EXCLUDED.statement_count, status = EXCLUDED.status,
    requester_id = EXCLUDED.requester_id, requester_role = EXCLUDED.requester_role, approver_id = EXCLUDED.approver_id,
    reason_text = EXCLUDED.reason_text, failure = EXCLUDED.failure, created_at = EXCLUDED.created_at,
    updated_at = EXCLUDED.updated_at, approved_at = EXCLUDED.approved_at, executed_at = EXCLUDED.executed_at,
    version = EXCLUDED.version, payee_digest = EXCLUDED.payee_digest;
  IF NOT FOUND THEN
    RAISE EXCEPTION '지급 승인 행이 없어 옛 표를 따라 쓰지 못했다: %', NEW.approval_id;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION payout_approval_follow() TO ops_app;
--> statement-breakpoint
-- 두 트리거 모두 앱이나 사람이 직접 쓴 때만 움직인다(pg_trigger_depth() = 0). 조건이 없으면 서로를 불러 판 번호가 어긋난다.
DROP TRIGGER payout_approval_mirror_trg ON payout_approval;
--> statement-breakpoint
CREATE TRIGGER payout_approval_mirror_trg
AFTER INSERT OR UPDATE ON payout_approval
FOR EACH ROW WHEN (pg_trigger_depth() = 0) EXECUTE FUNCTION payout_approval_mirror();
--> statement-breakpoint
CREATE TRIGGER payout_approval_follow_trg
AFTER INSERT OR UPDATE ON payout_batch_approval
FOR EACH ROW WHEN (pg_trigger_depth() = 0) EXECUTE FUNCTION payout_approval_follow();
