-- peaket:no-transaction
-- 회차의 운영 명령을 시간순으로 읽는 인덱스(ADR-0703·0704): 공연 리포트의 시간순 기록, 분석 수집 파일, 포스트모템 초안이 읽는다.
-- 늘 쓰는 표라 쓰기를 막지 않게 트랜잭션 밖에서 만든다. 끊겨 INVALID 인덱스가 남았을 수 있어 먼저 지운다(docs/devops.md §7.2).
DROP INDEX CONCURRENTLY IF EXISTS ops_command_event_idx;
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS ops_command_event_idx ON ops_command (event_id, created_at);
