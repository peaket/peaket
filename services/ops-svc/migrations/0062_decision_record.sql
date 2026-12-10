-- F-04-21-close(OPS-250): 결정 기록 표. docs/data.md §2 decision_record(+version), docs/features/analytics.md §10.3.
-- 작성은 commander가 하고, 고치기는 확인 대기에서만 판(version)을 1씩 올린다(If-Match, guidelines §12).
-- 고치기는 UPDATE … WHERE id = $1 AND version = $2 AND status = 'AWAITING_CHECK' 한 문장이고 같은 트랜잭션에 감사를 덧붙인다(data.md §5).
-- 회차·결정자는 다른 논리 DB라 외래키가 없다. 분석 요약에 개인정보를 쓰지 않는다. 행 지우기는 주지 않는다(5년 파기는 정비 몫, data.md §6).
CREATE TABLE "decision_record" (
  "id" uuid PRIMARY KEY,
  "event_id" uuid NOT NULL,
  "trigger_rule" text NOT NULL,
  "trigger_stage" text NOT NULL,
  "kind" text NOT NULL,
  "summary" text NOT NULL,
  "decision" text NOT NULL,
  "evidence_strength" text NOT NULL,
  "expected_effect" jsonb NOT NULL,
  "revert_condition" text,
  "ref" text,
  "partner_response" text,
  "status" text DEFAULT 'AWAITING_CHECK' NOT NULL,
  "check_result" text,
  "decided_by" uuid NOT NULL,
  "decided_at" timestamp with time zone NOT NULL,
  "version" integer DEFAULT 1 NOT NULL,
  CONSTRAINT "decision_record_trigger_stage_check" CHECK ("trigger_stage" IN ('R0', 'R1', 'R2', 'R3')),
  CONSTRAINT "decision_record_kind_check" CHECK ("kind" IN ('OPERATING_DEFAULT', 'PRODUCT', 'SALES_POLICY', 'BOT_POLICY', 'PARTNER_RECOMMENDATION', 'TARGET')),
  CONSTRAINT "decision_record_summary_check" CHECK (char_length("summary") <= 4000),
  CONSTRAINT "decision_record_decision_check" CHECK (char_length("decision") <= 4000),
  CONSTRAINT "decision_record_evidence_check" CHECK ("evidence_strength" IN ('WEAK', 'MEDIUM', 'STRONG')),
  CONSTRAINT "decision_record_effect_check" CHECK (jsonb_typeof("expected_effect") = 'object'),
  CONSTRAINT "decision_record_revert_check" CHECK ("revert_condition" IS NULL OR char_length("revert_condition") <= 4000),
  CONSTRAINT "decision_record_partner_response_check" CHECK ("partner_response" IS NULL OR "partner_response" IN ('ACCEPTED', 'DECLINED', 'NONE')),
  CONSTRAINT "decision_record_status_check" CHECK ("status" IN ('AWAITING_CHECK', 'CHECKED', 'WITHDRAWN')),
  CONSTRAINT "decision_record_check_result_check" CHECK ("check_result" IS NULL OR "check_result" IN ('MET', 'NOT_MET', 'INCONCLUSIVE')),
  CONSTRAINT "decision_record_checked_result_check" CHECK (("status" = 'CHECKED') = ("check_result" IS NOT NULL)),
  CONSTRAINT "decision_record_version_check" CHECK ("version" > 0)
);
--> statement-breakpoint
-- 목록(data.md §5 '결정 기록 목록'): 회차를 주면 앞 색인, 아니면 뒤 색인의 범위 훑기
CREATE INDEX IF NOT EXISTS "decision_record_event_idx" ON "decision_record" USING btree ("event_id", "decided_at" DESC, "id" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "decision_record_decided_idx" ON "decision_record" USING btree ("decided_at" DESC, "id" DESC);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "decision_record" TO ops_app;
-- 0015의 ALTER DEFAULT PRIVILEGES가 새 표에 DELETE를 미리 준다. 결정 기록은 지우지 않으므로 되돌린다.
REVOKE DELETE ON "decision_record" FROM ops_app;
--> statement-breakpoint
-- 결정 기록 작성 멱등 작업 이름을 더한다(0048의 검사 목록 + 1). 0048 이후 이 검사를 바꾼 마이그레이션은 없다.
-- 검사 제약 바꾸기는 docs/devops.md §7.2의 NOT VALID 꼴이다(0053·0060과 같다).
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
-- 기존 행은 모두 옛 목록 안이라 바로 확인한다(작은 표, 24시간 보관)
ALTER TABLE idempotency_record VALIDATE CONSTRAINT idempotency_record_operation_check;
