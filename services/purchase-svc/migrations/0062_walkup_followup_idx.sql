-- peaket:no-transaction
-- 거절된 환불 찾기(드물어 늘 작다)와 취소 번호로 판매 찾기(운영 결제 도구, ADR-0690).
-- 끊겨 INVALID 인덱스가 남은 채 다시 돌면 IF NOT EXISTS가 그것을 건너뛰므로 먼저 지운다.
DROP INDEX CONCURRENTLY IF EXISTS "walkup_sale_refund_failed_idx";
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "walkup_sale_refund_failed_idx" ON "walkup_sale" USING btree ("refund_failed_at") WHERE "walkup_sale"."refund_failed_at" is not null;
--> statement-breakpoint
DROP INDEX CONCURRENTLY IF EXISTS "walkup_sale_cancellation_key";
--> statement-breakpoint
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "walkup_sale_cancellation_key" ON "walkup_sale" USING btree ("cancellation_id") WHERE "walkup_sale"."cancellation_id" is not null;
