-- peaket:no-transaction
-- 구매 확정을 기다리거나 예치를 골랐는지 아직 모르는 주문만 담은 인덱스(ADR-0632). 릴레이가 1분마다 찾는다.
-- 끊겨 INVALID 인덱스가 남은 채 다시 돌면 IF NOT EXISTS가 그것을 건너뛰므로 먼저 지운다(docs/devops.md §7.2).
DROP INDEX CONCURRENTLY IF EXISTS "merch_order_escrow_due_idx";
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "merch_order_escrow_due_idx" ON "merch_order" USING btree ("escrow_next_at") WHERE "pg_store" = 'ESCROW' and "status" = 'PAID' and "purchase_confirmed_at" is null and ("escrow" or "escrow_checked_at" is null);
