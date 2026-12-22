-- peaket:no-transaction
-- 보내지 못한 판정 알림만 받치는 부분 인덱스(ADR-0517 결정 3). 조건은 drizzle-store.ts의 DECISION_NOTICE_TARGET과 같다. 잡기 차례는 다음 볼 시각(빈 값 먼저) → 요청 시각이다.
-- 끊겨 INVALID 인덱스가 남은 채 다시 돌면 IF NOT EXISTS가 그것을 건너뛰므로 먼저 지운다(docs/devops.md §7.2).
DROP INDEX CONCURRENTLY IF EXISTS event_cancellation_request_decision_notice_idx;
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS event_cancellation_request_decision_notice_idx ON event_cancellation_request (decision_notice_next_at NULLS FIRST, requested_at)
  WHERE decision_notice_sent_at IS NULL AND promoter_id IS NOT NULL
    AND (status = 'REJECTED' OR (refund_job_state IS NOT NULL AND status IN ('APPROVED', 'RUNNING', 'PAUSED', 'REFUND_WINDOW', 'COMPLETED')));
