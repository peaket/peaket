-- 0068이 NOT VALID로 더한 검사를 옛 줄까지 검증한다. 다른 트랜잭션이라 훑는 동안 정산을 막지 않는다.
ALTER TABLE "settlement_statement" VALIDATE CONSTRAINT "settlement_statement_return_fee_check";
--> statement-breakpoint
ALTER TABLE "statement_source" VALIDATE CONSTRAINT "statement_source_kind_check";
