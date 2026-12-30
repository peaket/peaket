-- 파트너 권고(ADR-0667 결정 4, ADR-0705, docs/data.md decision_record): 파트너에게 보일 글과 파트너가 답한 때.
-- 결정 본문과 분석 요약에는 내부 규칙의 수치가 들 수 있어 파트너에게 보내지 않는다. 글이 있는 권고만 보인다.
ALTER TABLE decision_record ADD COLUMN IF NOT EXISTS partner_note text;
--> statement-breakpoint
ALTER TABLE decision_record ADD COLUMN IF NOT EXISTS partner_responded_at timestamptz;
--> statement-breakpoint
ALTER TABLE decision_record ADD CONSTRAINT decision_record_partner_note_check
  CHECK (partner_note IS NULL OR (kind = 'PARTNER_RECOMMENDATION' AND char_length(partner_note) BETWEEN 1 AND 500)) NOT VALID;
--> statement-breakpoint
-- 멱등 작업 이름에 인시던트 선언을 더한다(0062의 목록 + 1)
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
  'CREATE_OPS_DECISION', 'CREATE_OPS_INCIDENT'
)) NOT VALID;
