-- FEAT-payment-ops-tools-2026-12-18: 운영 콘솔 결제 도구 승인 업무(ADR-0477, payment §4.1·§8, data.md).
-- 공용 승인 종류에 PAYMENT_REFUND_RESEND·PAYMENT_LEDGER_CORRECTION을 더하고 도구 값 payment_ops_action 표를 만든다.
-- 원문·사유 글·개인정보는 이 표에 두지 않는다(precheck·result는 payment/도메인이 준 정규화 사실만).
ALTER TABLE approval_request DROP CONSTRAINT IF EXISTS approval_request_kind_check;
--> statement-breakpoint
ALTER TABLE approval_request ADD CONSTRAINT approval_request_kind_check CHECK (kind IN (
  'SYSTEM_FAULT_REFUND', 'DISCRETIONARY_WAIVER', 'TRANSFER_RECLAIM', 'BOOKING_RESTRICTION', 'PAYOUT_BATCH',
  'SETTLEMENT_ADJUSTMENT', 'COMMANDER_ROLE_CHANGE', 'CONTRACT_TERMS_CHANGE', 'MINOR_CONTRACT_CANCEL',
  'SALE_SUSPENSION', 'SALE_RESUMPTION', 'FRAUD_ACTION', 'PAYMENT_REFUND_RESEND', 'PAYMENT_LEDGER_CORRECTION'
)) NOT VALID;
--> statement-breakpoint
ALTER TABLE approval_request VALIDATE CONSTRAINT approval_request_kind_check;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS payment_ops_action (
  approval_id uuid PRIMARY KEY REFERENCES approval_request (id),
  action text NOT NULL,
  domain text NOT NULL,
  target_id uuid NOT NULL,
  order_id uuid NOT NULL,
  cancellation_id text NOT NULL,
  attempt smallint NOT NULL,
  amount integer NOT NULL,
  pg text NOT NULL,
  status text NOT NULL,
  precheck jsonb NOT NULL,
  result jsonb,
  result_code text,
  created_at timestamp with time zone NOT NULL,
  updated_at timestamp with time zone NOT NULL,
  executed_at timestamp with time zone,
  CONSTRAINT payment_ops_action_action_check CHECK (action IN ('REFUND_RESEND', 'RECORD_PG_REFUND')),
  CONSTRAINT payment_ops_action_domain_check CHECK (domain IN ('TICKET', 'GOODS')),
  CONSTRAINT payment_ops_action_attempt_check CHECK (attempt BETWEEN 0 AND 3),
  CONSTRAINT payment_ops_action_amount_check CHECK (amount > 0),
  CONSTRAINT payment_ops_action_pg_check CHECK (pg IN ('TOSS', 'PORTONE', 'SIMULATOR')),
  CONSTRAINT payment_ops_action_status_check CHECK (status IN ('PENDING_APPROVAL', 'EXECUTING', 'DONE', 'FAILED', 'REJECTED')),
  CONSTRAINT payment_ops_action_precheck_object_check CHECK (jsonb_typeof(precheck) = 'object'),
  CONSTRAINT payment_ops_action_result_object_check CHECK (result IS NULL OR jsonb_typeof(result) = 'object')
);
--> statement-breakpoint
-- 같은 취소 행(도메인·대상·취소 ID·시도)에 열린 요청은 하나만 둔다(DONE·REJECTED만 닫힌다).
CREATE UNIQUE INDEX IF NOT EXISTS payment_ops_action_open_uq ON payment_ops_action (domain, target_id, cancellation_id, attempt)
  WHERE status IN ('PENDING_APPROVAL', 'EXECUTING', 'FAILED');
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON payment_ops_action TO ops_app;
--> statement-breakpoint
-- 0015의 ALTER DEFAULT PRIVILEGES가 새 표에 DELETE를 미리 준 것을 되돌린다(앱은 넣기·읽기·고치기만 한다).
REVOKE DELETE, TRUNCATE ON payment_ops_action FROM ops_app;
--> statement-breakpoint
REVOKE ALL ON payment_ops_action FROM ops_partner;
