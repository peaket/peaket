-- 0060이 NOT VALID로 건 검사를 옛 줄까지 검증한다. 다른 트랜잭션이라 훑는 동안 쓰기를 막지 않는다(SHARE UPDATE EXCLUSIVE, docs/devops.md §7.2).
ALTER TABLE "walkup_sale" VALIDATE CONSTRAINT "walkup_sale_cancel_reason_check";
--> statement-breakpoint
ALTER TABLE "walkup_sale_event" VALIDATE CONSTRAINT "walkup_sale_event_kind_check";
--> statement-breakpoint
ALTER TABLE "compensation" VALIDATE CONSTRAINT "compensation_payee_check";
