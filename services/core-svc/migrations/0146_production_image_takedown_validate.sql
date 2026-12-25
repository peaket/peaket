-- 0145가 NOT VALID로 더한 검사 둘을 옛 줄까지 검증한다. 다른 트랜잭션이라 훑는 동안 쓰기를 막지 않는다(SHARE UPDATE EXCLUSIVE).
ALTER TABLE "production_image" VALIDATE CONSTRAINT "production_image_location_check";
--> statement-breakpoint
ALTER TABLE "partner_inbox" VALIDATE CONSTRAINT "partner_inbox_kind_check";
