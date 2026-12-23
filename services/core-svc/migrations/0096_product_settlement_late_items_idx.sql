-- peaket:no-transaction
-- 상품 정산의 늦은 항목과 계산 뒤 환급(ADR-0538): 아직 정산서에 들지 않은 항목 찾기, 끝난 환급을 끝난 차례로 훑기.
-- 동시 생성은 트랜잭션 밖에서만 돈다(docs/devops.md §7.2). 끊겨 INVALID 인덱스가 남은 채 다시 돌면 IF NOT EXISTS가 그것을 건너뛰므로 먼저 지운다.
DROP INDEX CONCURRENTLY IF EXISTS "merch_order_item_unsettled_idx";
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "merch_order_item_unsettled_idx" ON "merch_order_item" USING btree ("promoter_id", "order_id") WHERE "statement_id" is null;
--> statement-breakpoint
DROP INDEX CONCURRENTLY IF EXISTS "merch_refund_settled_idx";
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "merch_refund_settled_idx" ON "merch_refund" USING btree ("updated_at", "id") WHERE "status" = 'CANCELLED';
