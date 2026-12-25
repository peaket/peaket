-- peaket:no-transaction
-- 3년 지난 공연 그림의 조치 기록과 열람 기록을 찾는 색인(정비 일 production-image-record-retention, 0147).
-- 동시 생성은 트랜잭션 밖에서만 돈다(docs/devops.md §7.2). 끊겨 INVALID 인덱스가 남은 채 다시 돌면 IF NOT EXISTS가 그것을 건너뛰므로 먼저 지운다.
DROP INDEX CONCURRENTLY IF EXISTS "production_image_takedown_at_idx";
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "production_image_takedown_at_idx" ON "production_image_takedown" USING btree ("taken_down_at","id");
--> statement-breakpoint
DROP INDEX CONCURRENTLY IF EXISTS "production_image_view_at_idx";
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "production_image_view_at_idx" ON "production_image_view" USING btree ("viewed_at","id");
