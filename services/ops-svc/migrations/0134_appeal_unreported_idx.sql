-- peaket:no-transaction
-- core-svc에 아직 돌려주지 않은 소명 결정만 훑는 인덱스(0128의 칸, ADR-0625). 행이 든 소명 링크 표라 쓰기를 막지 않게 트랜잭션 밖에서 만든다.
-- 끊겨 INVALID 인덱스가 남은 채 다시 돌면 IF NOT EXISTS가 그것을 건너뛰므로 먼저 지운다(docs/devops.md §7.2).
DROP INDEX CONCURRENTLY IF EXISTS appeal_account_unreported_idx;
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS appeal_account_unreported_idx ON appeal_account (created_at) WHERE source IS NOT NULL AND reported_at IS NULL;
