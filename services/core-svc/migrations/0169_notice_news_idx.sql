-- peaket:no-transaction
-- 굿즈 주문 확인·발송·반품 알림이 1분마다 하루 안의 소식을 읽는 인덱스 셋(ADR-0681·0682)과, 0168이 더한 검사 둘의 옛 줄 검증.
-- 끊겨 INVALID 인덱스가 남은 채 다시 돌면 IF NOT EXISTS가 그것을 건너뛰므로 먼저 지운다(docs/devops.md §7.2).
DROP INDEX CONCURRENTLY IF EXISTS "merch_order_paid_idx";
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "merch_order_paid_idx" ON "merch_order" USING btree ("paid_at") WHERE "status" = 'PAID';
--> statement-breakpoint
DROP INDEX CONCURRENTLY IF EXISTS "merch_order_item_shipped_idx";
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "merch_order_item_shipped_idx" ON "merch_order_item" USING btree ("shipped_at") WHERE "tracking_no" is not null;
--> statement-breakpoint
DROP INDEX CONCURRENTLY IF EXISTS "merch_order_item_return_requested_idx";
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "merch_order_item_return_requested_idx" ON "merch_order_item" USING btree ("return_requested_at") WHERE "return_requested_at" is not null;
--> statement-breakpoint
ALTER TABLE "partner_notification" VALIDATE CONSTRAINT "partner_notification_kind_check";
--> statement-breakpoint
ALTER TABLE "partner_inbox" VALIDATE CONSTRAINT "partner_inbox_kind_check";
