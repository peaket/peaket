-- peaket:no-transaction
-- 아직 CS 처리함에 보내지 않은 현장 확인 건만 받치는 부분 인덱스(GAT-310, ADR-0532 결정 1). 보내면 빠지므로 작게 남는다.
-- 끊겨 INVALID 인덱스가 남은 채 다시 돌면 IF NOT EXISTS가 그것을 건너뛰므로 먼저 지운다(docs/devops.md §7.2).
DROP INDEX CONCURRENTLY IF EXISTS gate_flag_case_pending_idx;
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS gate_flag_case_pending_idx ON gate_flag (resolved_at, id)
  WHERE case_opened_at IS NULL AND status IN ('SUSPECT', 'UNDETERMINED');
