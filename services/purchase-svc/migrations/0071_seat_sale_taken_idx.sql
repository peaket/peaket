-- peaket:no-transaction
-- 한 좌석에 진행 중·팔림·유보 줄이 하나만 있게 유일 색인을 넓힌다(ADR-0710). 새 색인을 먼저 만들고 옛것을 지워 그 사이에도 이중 판매를 막는다.
-- 판매 예약 문장의 on conflict (… where status in ('PENDING', 'SOLD'))는 새 색인도 골라 쓴다. 끊긴 뒤 다시 돌 때를 위해 먼저 지운다(docs/devops.md §7.2).
DROP INDEX CONCURRENTLY IF EXISTS "seat_sale_taken_key";
--> statement-breakpoint
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "seat_sale_taken_key" ON "seat_sale" USING btree ("event_id","seat_id") WHERE "seat_sale"."status" in ('PENDING', 'SOLD', 'RESERVED');
--> statement-breakpoint
DROP INDEX CONCURRENTLY IF EXISTS "seat_sale_active_key";
