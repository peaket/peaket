-- F-06-4 GAT-310 잔여(ADR-0415): 예매 제한 집행 사본의 보낼 사본(booking_restriction_dispatch).
-- 정본은 docs/data.md booking_restriction_dispatch·§5.1 '예매 제한 보낼 사본' 행, 동작은 docs/features/queue-admission.md §6 '예매 제한 확인'이다.
-- 제한을 걸거나 풀 때 booking_restriction 행과 같은 트랜잭션에 queue·purchase 두 받는 곳의 행을 넣는다(계정·받는 곳마다 한 행, 받는 쪽 사본 q:rst·s:rst가 계정 단위라서).
-- 판(version)이 같거나 클 때만 바꿔 넣고, 작업 워커가 행에 적힌 값(제한 ID·상태·끝 시각·판)을 SetBookingRestriction으로 보낸다.
-- 보낸 결과는 판이 그대로일 때만 적어, 보내는 사이 더 큰 판이 들어오면 옛 판의 결과가 새 행을 덮지 않는다.
-- 시각 값(next_attempt_at·claimed_until)은 앱 시계로 넣고 SQL 기본값을 쓰지 않는다. 다른 논리 DB를 가리키지 않으므로 외래키는 없다
-- (제한 ID는 이 DB의 booking_restriction이지만, 같은 사건의 새 제한은 행 ID를 바꿔 쓰므로 외래키를 걸지 않는다).
CREATE TABLE IF NOT EXISTS booking_restriction_dispatch (
  account_id uuid NOT NULL,
  target text NOT NULL,
  restriction_id uuid NOT NULL,
  restriction_state text NOT NULL,
  ends_at timestamptz NOT NULL,
  version bigint NOT NULL,
  state text NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz,
  claimed_until timestamptz,
  last_error text,
  result text,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  CONSTRAINT booking_restriction_dispatch_pkey PRIMARY KEY (account_id, target),
  CONSTRAINT booking_restriction_dispatch_target_check CHECK (target IN ('QUEUE', 'PURCHASE')),
  CONSTRAINT booking_restriction_dispatch_restriction_state_check CHECK (restriction_state IN ('ACTIVE', 'LIFTED')),
  CONSTRAINT booking_restriction_dispatch_state_check CHECK (state IN ('PENDING', 'APPLIED', 'FAILED')),
  CONSTRAINT booking_restriction_dispatch_attempts_check CHECK (attempts >= 0),
  CONSTRAINT booking_restriction_dispatch_version_check CHECK (version >= 1),
  CONSTRAINT booking_restriction_dispatch_last_error_check CHECK (last_error IS NULL OR char_length(last_error) <= 64)
);
--> statement-breakpoint
-- 보낼 사본 잡기: WHERE state <> 'APPLIED' AND next_attempt_at <= $now … ORDER BY next_attempt_at LIMIT 50 FOR UPDATE SKIP LOCKED(data.md §5.1)
CREATE INDEX IF NOT EXISTS booking_restriction_dispatch_due_idx ON booking_restriction_dispatch (next_attempt_at) WHERE state <> 'APPLIED';
--> statement-breakpoint
-- 관제 경로·작업 워커 역할(0015의 기본 권한이 새 표에도 주지만, 기본 권한을 만든 역할과 다를 수 있어 다시 적는다)
GRANT SELECT, INSERT, UPDATE, DELETE ON booking_restriction_dispatch TO ops_app;
