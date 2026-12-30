-- 유보석에서 0원으로 발행한 초대권(ADR-0712, docs/features/reserved-seats.md §5.3, docs/data.md ticket).
-- 상수 기본값이라 표를 다시 쓰지 않는다. 검사는 NOT VALID로 더하고, 옛 행은 0053이 따로 확인한다(docs/devops.md §7.2).
ALTER TABLE ticket ADD COLUMN IF NOT EXISTS invitation boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE ticket DROP CONSTRAINT IF EXISTS ticket_invitation_check;
--> statement-breakpoint
ALTER TABLE ticket ADD CONSTRAINT ticket_invitation_check CHECK (NOT invitation OR paper) NOT VALID;
