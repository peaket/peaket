-- peaket:no-transaction
-- 5분 작업이 아직 끝나지 않은 양도 회수 예고만 훑는 인덱스(0126의 칸, ADR-0623). 행이 든 승인 업무 표라 쓰기를 막지 않게 트랜잭션 밖에서 만든다.
-- 끊겨 INVALID 인덱스가 남은 채 다시 돌면 IF NOT EXISTS가 그것을 건너뛰므로 먼저 지운다(docs/devops.md §7.2).
DROP INDEX CONCURRENTLY IF EXISTS approval_request_reclaim_notice_idx;
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS approval_request_reclaim_notice_idx ON approval_request (created_at) WHERE reclaim_notice_state IN ('NONE', 'SENDING', 'OPEN');
