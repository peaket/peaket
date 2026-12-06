-- F-04-21 OPS-250 결정 기록 API(docs/data.md decision_record, docs/features/analytics.md §10.3, POL-040).
-- commander가 회차·마감 단계·규칙을 계기로 결정을 남기고, 확인 완료·철회로 상태를 옮긴다.
-- version은 1부터 시작해 고칠 때마다 1 오르고, 강한 ETag와 PATCH의 If-Match가 이 값을 쓴다(guidelines §12).
-- 색인 셋: 목록 keyset(event_id, decided_at DESC, id DESC), 리포트 확인 대기(event_id, status, decided_at),
-- 리포트 규칙 판정 연결(event_id, trigger_stage, trigger_rule, decided_at DESC).
CREATE TABLE IF NOT EXISTS "decision_record" (
  "id" uuid PRIMARY KEY,
  "event_id" uuid NOT NULL,
  "trigger_rule" text NOT NULL,
  "trigger_stage" text NOT NULL,
  "kind" text NOT NULL,
  "summary" text NOT NULL,
  "decision" text NOT NULL,
  "evidence_strength" text NOT NULL,
  "expected_effect" jsonb NOT NULL,
  "revert_condition" text NOT NULL,
  "ref" text,
  "partner_response" text DEFAULT 'NONE' NOT NULL,
  "status" text DEFAULT 'AWAITING_CHECK' NOT NULL,
  "check_result" text,
  "decided_by" uuid NOT NULL,
  "decided_at" timestamp with time zone NOT NULL,
  "version" integer DEFAULT 1 NOT NULL,
  CONSTRAINT "decision_record_trigger_stage_check" CHECK ("trigger_stage" in ('R0', 'R1', 'R2', 'R3')),
  CONSTRAINT "decision_record_kind_check" CHECK ("kind" in ('OPERATING_DEFAULT', 'PRODUCT', 'SALES_POLICY', 'BOT_POLICY', 'PARTNER_RECOMMENDATION', 'TARGET')),
  CONSTRAINT "decision_record_summary_check" CHECK (char_length("summary") between 1 and 4000),
  CONSTRAINT "decision_record_decision_check" CHECK (char_length("decision") between 1 and 4000),
  CONSTRAINT "decision_record_evidence_strength_check" CHECK ("evidence_strength" in ('WEAK', 'MEDIUM', 'STRONG')),
  CONSTRAINT "decision_record_revert_condition_check" CHECK (char_length("revert_condition") between 1 and 4000),
  CONSTRAINT "decision_record_partner_response_check" CHECK ("partner_response" in ('ACCEPTED', 'DECLINED', 'NONE')),
  CONSTRAINT "decision_record_status_check" CHECK ("status" in ('AWAITING_CHECK', 'CHECKED', 'WITHDRAWN')),
  CONSTRAINT "decision_record_check_result_check" CHECK ("check_result" is null or "check_result" in ('MET', 'NOT_MET', 'INCONCLUSIVE')),
  CONSTRAINT "decision_record_version_check" CHECK ("version" >= 1),
  CONSTRAINT "decision_record_status_check_result_check" CHECK (
    ("status" = 'AWAITING_CHECK' and "check_result" is null)
    or ("status" = 'CHECKED' and "check_result" is not null)
    or "status" = 'WITHDRAWN'
  )
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "decision_record_event_decided_idx" ON "decision_record" USING btree ("event_id", "decided_at" DESC, "id" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "decision_record_event_status_idx" ON "decision_record" USING btree ("event_id", "status", "decided_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "decision_record_event_rule_idx" ON "decision_record" USING btree ("event_id", "trigger_stage", "trigger_rule", "decided_at" DESC);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "decision_record" TO ops_app;
--> statement-breakpoint
-- 0015의 ALTER DEFAULT PRIVILEGES가 새 표에 DELETE를 미리 준다. 결정 기록은 지우지 않으므로 되돌린다.
REVOKE DELETE ON "decision_record" FROM ops_app;
--> statement-breakpoint
-- SCR-029 ④ 결정 기록 작성의 멱등 작업 이름을 더한다(0048의 검사 목록, 계획 §3.6).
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
  'CREATE_OPS_DECISION'
)) NOT VALID;
--> statement-breakpoint
ALTER TABLE idempotency_record VALIDATE CONSTRAINT idempotency_record_operation_check;
