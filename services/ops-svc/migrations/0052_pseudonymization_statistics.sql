-- OPS-210 통계작성 가명정보 처리 기록 접수(OPS-240 합친 단계). 정본: docs/features/analytics.md §11, docs/data.md `pseudonymization_log`.
-- 같은 (eventId, stage, runId)를 두 번 받지 않게 eventKey를 기본 키로 둔다. 기록 행은 0041의 pseudonymization_log에 쓴다.
CREATE TABLE IF NOT EXISTS pseudonymization_log_intake (
  event_key text PRIMARY KEY,
  log_id uuid NOT NULL,
  received_at timestamptz NOT NULL
);
--> statement-breakpoint
GRANT SELECT, INSERT ON pseudonymization_log_intake TO ops_app;
--> statement-breakpoint
-- 가명정보 처리 기록은 법정 보존 기록이라 앱이 지우거나 비우지 못한다(파기는 별도 절차·역할).
REVOKE DELETE, TRUNCATE, UPDATE ON pseudonymization_log_intake FROM ops_app;
--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON pseudonymization_log FROM ops_app;
--> statement-breakpoint
COMMENT ON TABLE pseudonymization_log_intake IS '마감 단계 가명정보 처리 기록 접수 키(OPS-210). 같은 eventKey는 pseudonymization_log 한 줄이다.';
