-- peaket:no-transaction
-- 3년 지난 가린 조치 기록을 찾는 색인(정비 일 review-takedown-retention, 0115)
-- 동시 생성은 트랜잭션 밖에서만 돈다(docs/devops.md §7.2). 끊겨 INVALID 인덱스가 남은 채 다시 돌면 IF NOT EXISTS가 그것을 건너뛰므로 먼저 지운다.
DROP INDEX CONCURRENTLY IF EXISTS "takedown_action_hidden_idx";
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "takedown_action_hidden_idx" ON "takedown_action" USING btree ("hidden_at", "id");
