-- peaket:no-transaction
-- 아직 CS 처리함에 보내지 않은 예외 통과 사후 검토만 받치는 부분 인덱스(offline-gate §7.2). 보내거나 결과를 적으면 빠지므로 작게 남는다.
-- 끊겨 INVALID 인덱스가 남은 채 다시 돌면 IF NOT EXISTS가 그것을 건너뛰므로 먼저 지운다(docs/devops.md §7.2).
DROP INDEX CONCURRENTLY IF EXISTS gate_flag_override_pending_idx;
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS gate_flag_override_pending_idx ON gate_flag (event_id)
  WHERE case_opened_at IS NULL AND kind = 'OVERRIDE_REVIEW' AND status = 'OPEN';
