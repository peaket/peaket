-- peaket:no-transaction
-- 아직 좌석을 돌리지 않은 보상만 담는 부분 색인(0065, ADR-0675). 끊긴 뒤 다시 돌 때를 위해 먼저 지운다(docs/devops.md §7.2).
DROP INDEX CONCURRENTLY IF EXISTS "order_compensation_seat_return_idx";
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "order_compensation_seat_return_idx" ON "order_compensation" USING btree ("canceled_at","order_id") WHERE "order_compensation"."status" = 'COMPENSATED' and "order_compensation"."reason" <> 'EVENT_CANCELLED' and "order_compensation"."seats_returned_at" is null;
