-- 온라인 표를 매표소에서 종이 표로 바꾸기(ADR-0708, docs/features/box-office.md §7.4, docs/data.md §2 ticket·paper_exchange_log).
-- 계정이 있는 표를 그대로 두고 지금 유효한 종이를 언제 뽑았는지만 적는다. 그래서 취소·환불·연기는 온라인 표의 길을 그대로 탄다.
-- 매표소에서 판 종이 표(paper)는 처음부터 종이라 이 칸이 비어 있다. 검사는 NOT VALID로 더하고 옛 행은 0055가 확인한다(docs/devops.md §7.2).
ALTER TABLE ticket ADD COLUMN IF NOT EXISTS paper_issued_at timestamptz;
--> statement-breakpoint
ALTER TABLE ticket ADD COLUMN IF NOT EXISTS paper_printed_at timestamptz;
--> statement-breakpoint
ALTER TABLE ticket DROP CONSTRAINT IF EXISTS ticket_paper_exchange_check;
--> statement-breakpoint
ALTER TABLE ticket ADD CONSTRAINT ticket_paper_exchange_check CHECK (
  (paper_issued_at IS NULL OR NOT paper) AND (paper_printed_at IS NULL OR paper_issued_at IS NOT NULL)
) NOT VALID;
--> statement-breakpoint
-- 누가 언제 어느 기기에서 바꾸고 뽑았는지. 더하기만 한다
CREATE TABLE IF NOT EXISTS paper_exchange_log (
  id uuid PRIMARY KEY,
  ticket_id uuid NOT NULL REFERENCES ticket (id),
  event_id uuid NOT NULL,
  action text NOT NULL,
  reason text,
  staff_account_id uuid NOT NULL,
  scanner_device_id uuid NOT NULL,
  created_at timestamptz NOT NULL,
  CONSTRAINT paper_exchange_log_action_check CHECK (action IN ('EXCHANGED', 'REISSUED', 'PRINTED')),
  CONSTRAINT paper_exchange_log_reason_check CHECK ((action = 'REISSUED') = (reason IS NOT NULL) AND (reason IS NULL OR reason IN ('LOST', 'DAMAGED', 'PRINT_FAILED')))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS paper_exchange_log_ticket_idx ON paper_exchange_log (ticket_id, created_at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS paper_exchange_log_event_idx ON paper_exchange_log (event_id, created_at);
