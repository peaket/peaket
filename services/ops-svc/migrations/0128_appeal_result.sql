-- 소명 ID → 계정 링크(0058)에 그 소명이 기다리는 결정과, 난 결정을 core-svc에 돌려준 때를 더한다(ADR-0625, docs/data.md appeal_account).
-- source가 비어 있는 옛 소명과 양도 회수 소명(ADR-0623이 따로 돌려준다)은 작업이 보지 않는다. 소명 글은 두지 않는다.
ALTER TABLE appeal_account
  ADD COLUMN IF NOT EXISTS source text,
  ADD COLUMN IF NOT EXISTS source_ref uuid,
  ADD COLUMN IF NOT EXISTS result text,
  ADD COLUMN IF NOT EXISTS result_note text,
  ADD COLUMN IF NOT EXISTS decided_at timestamptz,
  ADD COLUMN IF NOT EXISTS reported_at timestamptz;
ALTER TABLE appeal_account
  ADD CONSTRAINT appeal_account_source_check CHECK ((source IS NULL) = (source_ref IS NULL) AND (source IS NULL OR source IN ('RESTRICTION_APPROVAL', 'FRAUD_CASE'))) NOT VALID,
  ADD CONSTRAINT appeal_account_result_check CHECK (result IS NULL OR (decided_at IS NOT NULL AND result IN ('LIFTED', 'KEPT', 'ACCEPTED', 'REJECTED'))) NOT VALID;
CREATE INDEX IF NOT EXISTS appeal_account_unreported_idx ON appeal_account (created_at) WHERE source IS NOT NULL AND reported_at IS NULL;
