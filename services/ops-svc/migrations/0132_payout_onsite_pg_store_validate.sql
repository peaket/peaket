-- 0131이 NOT VALID로 바꾼 검사를 옛 줄까지 검증한다(ADR-0648). 다른 트랜잭션이라 훑는 동안 지급 승인을 막지 않는다(SHARE UPDATE EXCLUSIVE).
ALTER TABLE payout_approval VALIDATE CONSTRAINT payout_approval_pg_store_check;
--> statement-breakpoint
ALTER TABLE payout_batch_approval VALIDATE CONSTRAINT payout_batch_approval_pg_store_check;
