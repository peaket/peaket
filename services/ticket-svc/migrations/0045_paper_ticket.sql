-- 매표소에서 판 종이 표(ADR-0648, docs/features/box-office.md §7, docs/data.md §2 ticket·ticket_issue·scanner_change).
-- 산 사람의 계정을 받지 않으므로 종이 표만 두 계정이 빈다. 온라인 표의 계정이 비는 일은 ticket_paper_account_check가 막는다.
-- 표를 잠그고 훑지 않게 검사는 NOT VALID로 더하고, 옛 행은 0046이 따로 확인한다(docs/devops.md §7.2).
ALTER TABLE ticket ADD COLUMN IF NOT EXISTS paper boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE ticket DROP CONSTRAINT IF EXISTS ticket_paper_account_check;
--> statement-breakpoint
ALTER TABLE ticket ADD CONSTRAINT ticket_paper_account_check CHECK (
  (paper AND account_id IS NULL AND payer_account_id IS NULL)
  OR (NOT paper AND account_id IS NOT NULL AND payer_account_id IS NOT NULL)
) NOT VALID;
--> statement-breakpoint
ALTER TABLE ticket ALTER COLUMN account_id DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE ticket ALTER COLUMN payer_account_id DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE ticket_issue ALTER COLUMN payer_account_id DROP NOT NULL;
--> statement-breakpoint
-- 새 표를 스캐너에 알리는 종류 TICKET_ISSUED. scanner_change는 파티션 표라 부모에서 바꾸면 달 파티션과 DEFAULT의 검사도 함께 바뀐다
ALTER TABLE scanner_change DROP CONSTRAINT IF EXISTS scanner_change_kind_check;
--> statement-breakpoint
ALTER TABLE scanner_change ADD CONSTRAINT scanner_change_kind_check CHECK (kind IN ('KEY_REGISTERED', 'KEY_REVOKED', 'TICKET_ISSUED', 'TICKET_STATUS', 'SCAN_STATE', 'POLICY', 'PLACEMENT', 'FLAG', 'SESSION_TERMINATED')) NOT VALID;
