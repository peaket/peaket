-- 0070이 NOT VALID로 바꾼 검사를 옛 줄까지 검증한다(ADR-0648). 다른 트랜잭션이라 훑는 동안 결제와 정산을 막지 않는다.
ALTER TABLE "payment" VALIDATE CONSTRAINT "payment_pg_store_check";
--> statement-breakpoint
ALTER TABLE "payout_batch" VALIDATE CONSTRAINT "payout_batch_pg_store_check";
--> statement-breakpoint
ALTER TABLE "pg_balance_reconciliation" VALIDATE CONSTRAINT "pg_balance_reconciliation_pg_store_check";
--> statement-breakpoint
ALTER TABLE "settlement_statement" VALIDATE CONSTRAINT "settlement_statement_pg_store_check";
--> statement-breakpoint
ALTER TABLE "toss_seller" VALIDATE CONSTRAINT "toss_seller_pg_store_check";
