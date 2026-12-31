-- peaket:no-transaction
-- 표가 끝났는데 아직 환급하지 않은 부가 상품을 1분마다 찾는다(ADR-0674). 환급하면 상태가 바뀌어 빠지므로 늘 작다.
-- 끊겨 INVALID 인덱스가 남은 채 다시 돌면 IF NOT EXISTS가 그것을 건너뛰므로 먼저 지운다(docs/devops.md §7.2).
DROP INDEX CONCURRENTLY IF EXISTS "merch_order_item_ended_ticket_idx";
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "merch_order_item_ended_ticket_idx" ON "merch_order_item" USING btree ("order_id") WHERE "linked_ticket_ended_at" IS NOT NULL AND "status" = 'READY';
