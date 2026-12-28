-- peaket:no-transaction
-- 같은 판매자의 다른 주문에 쓴 송장인지 찾는 인덱스(ADR-0649). 송장을 등록할 때마다 한 번 읽는다.
-- 끊겨 INVALID 인덱스가 남은 채 다시 돌면 IF NOT EXISTS가 그것을 건너뛰므로 먼저 지운다(docs/devops.md §7.2).
DROP INDEX CONCURRENTLY IF EXISTS "merch_order_item_tracking_idx";
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "merch_order_item_tracking_idx" ON "merch_order_item" USING btree ("promoter_id", "tracking_no") WHERE "tracking_no" is not null;
