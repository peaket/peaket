-- peaket:no-transaction
-- statement_source 인덱스 둘(ADR-0524 결정 4): 이미 정산서에 든 항목·배송비를 source_id로 찾기, 상품 항목과 주문의 배송비가 정산서 전체에서 한 번만 들게 막기.
-- 0045 전에 만든 상품 줄은 is_product가 false라 유일 제약 밖이다. 그 줄도 source_id로 찾아 다시 싣지 않는다.
-- 동시 생성은 트랜잭션 밖에서만 돈다(docs/devops.md §7.2). 끊겨 INVALID 인덱스가 남은 채 다시 돌면 IF NOT EXISTS가 그것을 건너뛰므로 먼저 지운다.
DROP INDEX CONCURRENTLY IF EXISTS "statement_source_source_idx";
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "statement_source_source_idx" ON "statement_source" USING btree ("source_id");
--> statement-breakpoint
DROP INDEX CONCURRENTLY IF EXISTS "statement_source_product_once_key";
--> statement-breakpoint
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "statement_source_product_once_key" ON "statement_source" USING btree ("source_id", "kind") WHERE "is_product";
