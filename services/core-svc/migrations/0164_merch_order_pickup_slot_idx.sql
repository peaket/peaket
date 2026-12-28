-- peaket:no-transaction
-- 수령 시간대에 주문이 있는지 찾는 인덱스(ADR-0646). 시간대를 지울 때의 외래 키 검사도 이것을 쓴다. 현장 수령 주문만 담는다.
-- 끊겨 INVALID 인덱스가 남은 채 다시 돌면 IF NOT EXISTS가 그것을 건너뛰므로 먼저 지운다(docs/devops.md §7.2).
DROP INDEX CONCURRENTLY IF EXISTS "merch_order_pickup_slot_idx";
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "merch_order_pickup_slot_idx" ON "merch_order" USING btree ("pickup_slot_id") WHERE "pickup_slot_id" is not null;
