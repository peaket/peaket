-- peaket:no-transaction
-- 답을 기다리는 문의를 오래된 차례로 읽는다(ADR-0709). 끝난 문의는 5년까지 쌓이므로 답 없는 것만 담는다.
-- 끊겨 INVALID 인덱스가 남은 채 다시 돌면 IF NOT EXISTS가 그것을 건너뛰므로 먼저 지운다(docs/devops.md §7.2).
DROP INDEX CONCURRENTLY IF EXISTS "inquiry_unanswered_idx";
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "inquiry_unanswered_idx" ON "inquiry" USING btree ("created_at", "id") WHERE "status" IN ('RECEIVED', 'IN_PROGRESS');
