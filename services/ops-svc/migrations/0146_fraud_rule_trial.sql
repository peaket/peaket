-- 공연 사후분석의 조사 쪽 표(ADR-0666·0668·0700·0701, docs/features/forensic-replay.md §3.4·§4.2, F-04-26~F-04-28).
-- 1) 회차의 단계별 정상 범위. 사람 단위 값이 없다
CREATE TABLE IF NOT EXISTS fraud_step_baseline (
  event_id uuid NOT NULL,
  snapshot_version integer NOT NULL,
  step text NOT NULL,
  journey_count integer NOT NULL,
  p1_ms bigint,
  p50_ms bigint,
  p99_ms bigint,
  computed_at timestamptz NOT NULL,
  PRIMARY KEY (event_id, snapshot_version, step),
  CONSTRAINT fraud_step_baseline_step_check CHECK (step IN ('QUEUE_ENTER', 'ADMIT', 'HOLD_TRY', 'PAY_TRY', 'SALE')),
  CONSTRAINT fraud_step_baseline_count_check CHECK (journey_count >= 0)
);
--> statement-breakpoint
-- 2) 규칙 돌려 보기 한 번. 계정·묶음 ID와 기기·결제 수단 값이 없어 조사 기록이 지워진 뒤에도 남긴다
CREATE TABLE IF NOT EXISTS fraud_rule_trial (
  id uuid PRIMARY KEY,
  event_id uuid NOT NULL,
  snapshot_version integer NOT NULL,
  base_rule_version text NOT NULL,
  base_thresholds jsonb NOT NULL,
  changed_thresholds jsonb NOT NULL,
  reason text NOT NULL,
  status text NOT NULL,
  failure_reason text,
  requested_by uuid NOT NULL,
  requested_at timestamptz NOT NULL,
  claimed_at timestamptz,
  finished_at timestamptz,
  result jsonb,
  verdict_fraud integer DEFAULT 0 NOT NULL,
  verdict_normal integer DEFAULT 0 NOT NULL,
  verdict_unknown integer DEFAULT 0 NOT NULL,
  CONSTRAINT fraud_rule_trial_status_check CHECK (status IN ('RUNNING', 'DONE', 'FAILED')),
  CONSTRAINT fraud_rule_trial_failure_check CHECK ((status = 'FAILED') = (failure_reason IS NOT NULL)),
  CONSTRAINT fraud_rule_trial_result_check CHECK ((status = 'DONE') = (result IS NOT NULL)),
  CONSTRAINT fraud_rule_trial_finished_check CHECK ((status = 'RUNNING') = (finished_at IS NULL)),
  CONSTRAINT fraud_rule_trial_reason_check CHECK (char_length(reason) BETWEEN 5 AND 500)
);
--> statement-breakpoint
-- 회차마다 도는 시험은 하나다
CREATE UNIQUE INDEX IF NOT EXISTS fraud_rule_trial_running_uq ON fraud_rule_trial (event_id) WHERE status = 'RUNNING';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS fraud_rule_trial_event_idx ON fraud_rule_trial (event_id, requested_at DESC, id DESC);
--> statement-breakpoint
-- 계정마다 하루 횟수를 센다
CREATE INDEX IF NOT EXISTS fraud_rule_trial_requester_idx ON fraud_rule_trial (requested_by, requested_at);
--> statement-breakpoint
-- 3) 걸린 목록. 사람을 가리키므로 따로 두고 먼저 지운다. IP·기기·결제 수단 값은 넣지 않는다
CREATE TABLE IF NOT EXISTS fraud_rule_trial_cluster (
  id uuid PRIMARY KEY,
  trial_id uuid NOT NULL REFERENCES fraud_rule_trial (id) ON DELETE CASCADE,
  kind text NOT NULL,
  position integer NOT NULL,
  members jsonb NOT NULL,
  signals jsonb NOT NULL,
  shared_attributes jsonb NOT NULL,
  purchase_count integer NOT NULL,
  limit_per_person integer NOT NULL,
  score_band text NOT NULL,
  existing_case_id uuid,
  created_case_id uuid,
  verdict text,
  verdict_by uuid,
  verdict_at timestamptz,
  CONSTRAINT fraud_rule_trial_cluster_kind_check CHECK (kind IN ('ADDED', 'DROPPED')),
  CONSTRAINT fraud_rule_trial_cluster_band_check CHECK (score_band IN ('HIGH', 'MEDIUM', 'LOW')),
  CONSTRAINT fraud_rule_trial_cluster_verdict_check CHECK (verdict IN ('FRAUD', 'NORMAL', 'UNKNOWN')),
  CONSTRAINT fraud_rule_trial_cluster_verdict_by_check CHECK ((verdict IS NULL) = (verdict_by IS NULL) AND (verdict IS NULL) = (verdict_at IS NULL)),
  CONSTRAINT fraud_rule_trial_cluster_position_uq UNIQUE (trial_id, kind, position)
);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON fraud_step_baseline, fraud_rule_trial, fraud_rule_trial_cluster TO ops_app;
--> statement-breakpoint
-- 시험의 수를 2년 뒤에 지우는 일은 릴레이의 정비 역할이 한다. 사람을 가리키는 걸린 목록은 앱이 먼저 지운다
GRANT SELECT (id, requested_at), DELETE ON fraud_rule_trial TO ops_maintenance;
--> statement-breakpoint
-- 4) 규칙 돌려 보기에서 만든 사건의 출처. 정식 후보 목록에는 이 값이 있는 묶음을 넣지 않는다
ALTER TABLE fraud_cluster ADD COLUMN IF NOT EXISTS rule_trial_id uuid;
--> statement-breakpoint
-- 5) 원래 IP를 없앤 판의 새 해시(ADR-0668 결정 5). 원래 해시는 그대로 둔다
ALTER TABLE fraud_snapshot
  ADD COLUMN IF NOT EXISTS reduced_at timestamptz,
  ADD COLUMN IF NOT EXISTS reduced_hash bytea,
  ADD COLUMN IF NOT EXISTS reduced_table_hashes jsonb,
  ADD COLUMN IF NOT EXISTS reduced_row_counts jsonb;
--> statement-breakpoint
-- 파기 작업은 원래 해시를 읽어 견주고, 줄인 해시와 불일치만 적는다. 이 표에 개인정보는 없다
GRANT SELECT ON fraud_snapshot TO ops_purge_writer;
--> statement-breakpoint
GRANT UPDATE (reduced_at, reduced_hash, reduced_table_hashes, reduced_row_counts, verify_status, verified_at) ON fraud_snapshot TO ops_purge_writer;
--> statement-breakpoint
-- 6) 결정 기록이 규칙 돌려 보기도 계기로 받는다. 리포트의 마감 단계가 아니므로 단계 자리에는 TRIAL을 둔다
ALTER TABLE decision_record ADD COLUMN IF NOT EXISTS fraud_rule_trial_id uuid;
--> statement-breakpoint
ALTER TABLE decision_record DROP CONSTRAINT IF EXISTS decision_record_trigger_stage_check;
--> statement-breakpoint
ALTER TABLE decision_record ADD CONSTRAINT decision_record_trigger_stage_check
  CHECK (trigger_stage IN ('R0', 'R1', 'R2', 'R3', 'TRIAL') AND (trigger_stage = 'TRIAL') = (fraud_rule_trial_id IS NOT NULL)) NOT VALID;
--> statement-breakpoint
-- 7) 멱등 작업 이름 하나를 더한다(0062의 목록 + 1)
ALTER TABLE idempotency_record DROP CONSTRAINT IF EXISTS idempotency_record_operation_check;
--> statement-breakpoint
ALTER TABLE idempotency_record ADD CONSTRAINT idempotency_record_operation_check CHECK (operation IN (
  'CREATE_EVENT_CANCELLATION', 'CREATE_PARTNER_EVENT_CANCELLATION', 'CREATE_BOT_REVIEW_JUDGEMENT',
  'CREATE_OPS_COMMAND', 'DECIDE_VERIFICATION_APPEAL', 'CREATE_FRAUD_CASE', 'CREATE_FRAUD_APPEAL_REQUEST',
  'CREATE_FRAUD_CLUSTER_RUN', 'CREATE_FRAUD_ACTION_REQUEST', 'CLEAR_FRAUD_CASE',
  'CREATE_EVIDENCE_BUNDLE', 'CHANGE_EVIDENCE_HOLD', 'REQUEST_EVIDENCE_HOLD_END', 'CONFIRM_EVIDENCE_HOLD_END',
  'CREATE_EVIDENCE_EXPORT', 'CREATE_EXTERNAL_POST',
  'CREATE_OPS_NOTIFICATION_TEMPLATE', 'REVIEW_OPS_NOTIFICATION_TEMPLATE', 'SUBMIT_OPS_NOTIFICATION_TEMPLATE',
  'ACTIVATE_OPS_NOTIFICATION_TEMPLATE', 'RETIRE_OPS_NOTIFICATION_TEMPLATE',
  'CREATE_OPS_DECISION', 'CREATE_FRAUD_RULE_TRIAL'
)) NOT VALID;
