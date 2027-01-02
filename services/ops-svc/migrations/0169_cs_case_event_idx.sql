-- peaket:no-transaction
-- 회차의 CS 건을 읽는 인덱스(운영 기록 내보내기, ADR-0726). 쓰기를 막지 않게 트랜잭션 밖에서 만든다.
-- 끊겨 INVALID 인덱스가 남은 채 다시 돌면 IF NOT EXISTS가 그것을 건너뛰므로 먼저 지운다(docs/devops.md §7.2).
DROP INDEX CONCURRENTLY IF EXISTS cs_case_event_idx;
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS cs_case_event_idx ON cs_case (event_id, created_at) WHERE event_id IS NOT NULL;
