-- F-06-3 IR-02(GAT-290, J-T44, ADR-0452): 지급 만료 시도 원장 docs/data.md payout_expiry_attempt.
-- 정본: docs/data.md payout_expiry_attempt·'지급 만료 시도 원장', docs/features/settlement.md §5.1 '만료 응답 유실'.
-- ops가 payment에 15시 만료를 부르기 전에 묶음마다 한 행을 쓴다. 답을 잃어도 이 행으로 다시 묻고, 덜 보낸 알림·경보를 이어 보낸다.
-- 새 빈 표 하나만 더한다(이미 있는 표는 그대로). batch_id는 payment payout_batch.id, approval_id는 승인 업무 ID이고 외래키를 걸지 않는다.
CREATE TABLE IF NOT EXISTS payout_expiry_attempt (
  batch_id uuid PRIMARY KEY,
  approval_id uuid,
  pg text NOT NULL,
  payout_date date NOT NULL,
  status text NOT NULL,
  attempts integer NOT NULL,
  requested_at timestamptz NOT NULL,
  last_attempt_at timestamptz NOT NULL,
  last_error text,
  confirmed_at timestamptz,
  postponed_payout_date date,
  promoter_ids jsonb,
  notify_required boolean NOT NULL DEFAULT false,
  notify_claimed_until timestamptz,
  delivered_promoter_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  alerted_at timestamptz,
  notified_at timestamptz,
  CONSTRAINT payout_expiry_attempt_pg_check CHECK (pg IN ('TOSS', 'PORTONE')),
  CONSTRAINT payout_expiry_attempt_status_check CHECK (status IN ('REQUESTED', 'CONFIRMED', 'REFUSED')),
  CONSTRAINT payout_expiry_attempt_attempts_check CHECK (attempts >= 1),
  CONSTRAINT payout_expiry_attempt_last_error_check CHECK (last_error IS NULL OR last_error IN
    ('NO_RESPONSE', 'UNAVAILABLE', 'REJECTED', 'BAD_REPLY', 'NOTIFY_FAILED', 'ALERT_FAILED')),
  CONSTRAINT payout_expiry_attempt_confirmed_check CHECK (status <> 'CONFIRMED' OR
    (confirmed_at IS NOT NULL AND postponed_payout_date IS NOT NULL AND promoter_ids IS NOT NULL)),
  CONSTRAINT payout_expiry_attempt_lists_check CHECK (jsonb_typeof(delivered_promoter_ids) = 'array'
    AND (promoter_ids IS NULL OR jsonb_typeof(promoter_ids) = 'array')),
  CONSTRAINT payout_expiry_attempt_notified_check CHECK (notified_at IS NULL OR
    (status = 'CONFIRMED' AND notify_required AND alerted_at IS NOT NULL))
);
--> statement-breakpoint
-- 앱 역할은 읽기·넣기·고치기만 한다. 0015의 ALTER DEFAULT PRIVILEGES가 연 DELETE는 거둔다.
GRANT SELECT, INSERT, UPDATE ON payout_expiry_attempt TO ops_app;
--> statement-breakpoint
REVOKE DELETE, TRUNCATE ON payout_expiry_attempt FROM ops_app;
--> statement-breakpoint
REVOKE ALL ON payout_expiry_attempt FROM ops_partner;
