-- 0070이 NOT VALID로 다시 건 seat_sale의 검사 셋을 옛 행까지 확인한다(SHARE UPDATE EXCLUSIVE라 판매를 막지 않는다).
ALTER TABLE "seat_sale" VALIDATE CONSTRAINT "seat_sale_status_check";
--> statement-breakpoint
ALTER TABLE "seat_sale" VALIDATE CONSTRAINT "seat_sale_channel_account_check";
--> statement-breakpoint
ALTER TABLE "seat_sale" VALIDATE CONSTRAINT "seat_sale_reserved_check";
