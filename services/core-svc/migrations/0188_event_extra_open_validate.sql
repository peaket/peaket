-- 0187이 NOT VALID로 바꾼 두 검사를 옛 줄까지 검증한다. 다른 트랜잭션이라 훑는 동안 알림 넣기를 막지 않는다(SHARE UPDATE EXCLUSIVE, docs/devops.md §7.2).
ALTER TABLE "partner_inbox" VALIDATE CONSTRAINT "partner_inbox_kind_check";
--> statement-breakpoint
ALTER TABLE "notification_broadcast" VALIDATE CONSTRAINT "notification_broadcast_phase_check";
