-- peaket:no-transaction
-- 제한 중인 계정 목록을 최근에 건 것부터 읽는 인덱스(ADR-0679). 쓰기를 막지 않게 트랜잭션 밖에서 만든다.
-- 끊겨 INVALID 인덱스가 남은 채 다시 돌면 IF NOT EXISTS가 그것을 건너뛰므로 먼저 지운다(docs/devops.md §7.2).
DROP INDEX CONCURRENTLY IF EXISTS booking_restriction_active_idx;
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS booking_restriction_active_idx ON booking_restriction (starts_at, id) WHERE status = 'ACTIVE';
