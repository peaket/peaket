-- peaket:no-transaction
-- 파트너 알림함 인덱스 둘(ADR-0509): 한 판매자의 목록·읽지 않은 수(새것부터)와, 90일 [가정]이 지난 알림 지우기.
-- 동시 생성은 트랜잭션 밖에서만 돈다(docs/devops.md §7.2). 끊겨 INVALID 인덱스가 남은 채 다시 돌면 IF NOT EXISTS가 그것을 건너뛰므로 먼저 지운다.
DROP INDEX CONCURRENTLY IF EXISTS "partner_inbox_promoter_created_idx";
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "partner_inbox_promoter_created_idx" ON "partner_inbox" USING btree ("promoter_id", "created_at", "id");
--> statement-breakpoint
DROP INDEX CONCURRENTLY IF EXISTS "partner_inbox_created_idx";
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "partner_inbox_created_idx" ON "partner_inbox" USING btree ("created_at");
