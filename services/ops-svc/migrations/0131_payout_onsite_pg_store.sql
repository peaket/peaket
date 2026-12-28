-- 지급 묶음 승인이 매표소 단말기의 결제 상점 ONSITE를 받는다(ADR-0648, docs/data.md '지급 승인 공용 경로').
-- 공용 표에 쓴 행을 트리거가 옛 표 payout_approval에도 쓰므로(0069) 두 표를 함께 넓힌다. 한쪽만 넓히면 ONSITE 승인 요청이 옛 표의 검사에 걸려 통째로 실패한다.
-- 목록을 넓히기만 하므로 옛 줄은 모두 맞는다. NOT VALID라 표를 훑지 않고, 0132가 다른 트랜잭션에서 검증한다(docs/devops.md §7.2).
-- 옛 표를 먼저 잠근다(0069와 같은 차례. v1.0.0 파드가 옛 표 → 공용 표 차례로 잠근다).
ALTER TABLE payout_approval
  DROP CONSTRAINT IF EXISTS payout_approval_pg_store_check,
  ADD CONSTRAINT payout_approval_pg_store_check CHECK (pg_store IN ('STANDARD', 'ESCROW', 'ONSITE')) NOT VALID;
--> statement-breakpoint
ALTER TABLE payout_batch_approval
  DROP CONSTRAINT IF EXISTS payout_batch_approval_pg_store_check,
  ADD CONSTRAINT payout_batch_approval_pg_store_check CHECK (pg_store IN ('STANDARD', 'ESCROW', 'ONSITE')) NOT VALID;
