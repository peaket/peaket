-- peaket:no-transaction
-- 닫힌 지 3년 지난 사건을 찾는 색인(정비 일 fraud-case-retention, 0091)
-- 동시 생성은 트랜잭션 밖에서만 돈다(docs/devops.md §7.2). 끊겨 INVALID 인덱스가 남은 채 다시 돌면 IF NOT EXISTS가 그것을 건너뛰므로 먼저 지운다.
DROP INDEX CONCURRENTLY IF EXISTS "fraud_case_closed_idx";
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "fraud_case_closed_idx" ON "fraud_case" USING btree ("closed_at", "id") WHERE "closed_at" IS NOT NULL;
