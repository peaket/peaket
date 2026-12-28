-- peaket:no-transaction
-- 반품 뒷일(ADR-0628)이 1분마다 찾는 줄만 담은 인덱스: 환급할 반품, 끝난 거절, 반품 환급의 소식, 아직 정산하지 않은 반품 배송비.
-- 동시 생성은 트랜잭션 밖에서만 돈다(docs/devops.md §7.2). 끊겨 INVALID 인덱스가 남은 채 다시 돌면 IF NOT EXISTS가 그것을 건너뛰므로 먼저 지운다.
DROP INDEX CONCURRENTLY IF EXISTS "merch_order_item_return_open_idx";
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "merch_order_item_return_open_idx" ON "merch_order_item" USING btree ("order_id") WHERE "status" in ('RETURN_RECEIVED', 'DISPUTED');
--> statement-breakpoint
DROP INDEX CONCURRENTLY IF EXISTS "merch_order_item_return_resolved_idx";
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "merch_order_item_return_resolved_idx" ON "merch_order_item" USING btree ("return_resolved_at") WHERE "return_resolved_at" is not null;
--> statement-breakpoint
DROP INDEX CONCURRENTLY IF EXISTS "merch_refund_return_idx";
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "merch_refund_return_idx" ON "merch_refund" USING btree ("updated_at") WHERE "kind" = 'RETURN';
--> statement-breakpoint
DROP INDEX CONCURRENTLY IF EXISTS "merch_refund_return_fee_idx";
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "merch_refund_return_fee_idx" ON "merch_refund" USING btree ("updated_at") WHERE "return_fee" > 0 and "return_fee_statement_id" is null and "status" = 'CANCELLED';
