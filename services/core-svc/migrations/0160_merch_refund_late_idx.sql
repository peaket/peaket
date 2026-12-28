-- peaket:no-transaction
-- 끝난 반품 환급 가운데 기한을 아직 보지 않은 줄만 담은 인덱스(ADR-0630). 릴레이가 1분마다 찾는다.
-- 끊겨 INVALID 인덱스가 남은 채 다시 돌면 IF NOT EXISTS가 그것을 건너뛰므로 먼저 지운다(docs/devops.md §7.2).
DROP INDEX CONCURRENTLY IF EXISTS "merch_refund_late_idx";
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "merch_refund_late_idx" ON "merch_refund" USING btree ("updated_at") WHERE "kind" = 'RETURN' and "status" = 'CANCELLED' and "late_checked_at" is null;
