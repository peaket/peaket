-- 매표소 단말기의 결제 상점 ONSITE를 받는다(ADR-0648, docs/data.md payment.pg_store). 결제 원장과 정산서·지급 묶음·토스 셀러·잔액 대사가 같은 목록을 쓴다.
-- 목록을 넓히기만 하므로 옛 줄은 모두 맞고 N-1 파드가 쓰는 값도 그대로 받는다. NOT VALID라 표를 훑지 않고, 0071이 다른 트랜잭션에서 검증한다(docs/devops.md §7.2).
ALTER TABLE "payment" DROP CONSTRAINT IF EXISTS "payment_pg_store_check";
--> statement-breakpoint
ALTER TABLE "payment" ADD CONSTRAINT "payment_pg_store_check" CHECK ("payment"."pg_store" IN ('STANDARD', 'ESCROW', 'ONSITE')) NOT VALID;
--> statement-breakpoint
ALTER TABLE "payout_batch" DROP CONSTRAINT IF EXISTS "payout_batch_pg_store_check";
--> statement-breakpoint
ALTER TABLE "payout_batch" ADD CONSTRAINT "payout_batch_pg_store_check" CHECK ("payout_batch"."pg_store" in ('STANDARD', 'ESCROW', 'ONSITE')) NOT VALID;
--> statement-breakpoint
ALTER TABLE "pg_balance_reconciliation" DROP CONSTRAINT IF EXISTS "pg_balance_reconciliation_pg_store_check";
--> statement-breakpoint
ALTER TABLE "pg_balance_reconciliation" ADD CONSTRAINT "pg_balance_reconciliation_pg_store_check" CHECK ("pg_balance_reconciliation"."pg_store" in ('STANDARD', 'ESCROW', 'ONSITE')) NOT VALID;
--> statement-breakpoint
ALTER TABLE "settlement_statement" DROP CONSTRAINT IF EXISTS "settlement_statement_pg_store_check";
--> statement-breakpoint
ALTER TABLE "settlement_statement" ADD CONSTRAINT "settlement_statement_pg_store_check" CHECK ("settlement_statement"."pg_store" in ('STANDARD', 'ESCROW', 'ONSITE')) NOT VALID;
--> statement-breakpoint
ALTER TABLE "toss_seller" DROP CONSTRAINT IF EXISTS "toss_seller_pg_store_check";
--> statement-breakpoint
ALTER TABLE "toss_seller" ADD CONSTRAINT "toss_seller_pg_store_check" CHECK ("toss_seller"."pg_store" in ('STANDARD', 'ESCROW', 'ONSITE')) NOT VALID;
