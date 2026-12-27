-- 양도 회수 승인 업무에 예고를 보낸 상태와 받은 사람의 소명을 잇는다(ADR-0623, transfer-refund §7.1 '소명이 들어오는 길').
-- 소명 글은 core DB에만 있다. 여기에는 소명 ID와 낸 때만 둔다. 이 칸이 비어 있는 옛 업무에는 예고를 보내지 않는다.
ALTER TABLE approval_request
  ADD COLUMN IF NOT EXISTS reclaim_event_id uuid,
  ADD COLUMN IF NOT EXISTS reclaim_seat_label text,
  ADD COLUMN IF NOT EXISTS reclaim_notice_state text,
  ADD COLUMN IF NOT EXISTS reclaim_appeal_id uuid,
  ADD COLUMN IF NOT EXISTS reclaim_appeal_submitted_at timestamptz;
ALTER TABLE approval_request
  ADD CONSTRAINT approval_request_reclaim_notice_state_check CHECK (reclaim_notice_state IS NULL OR reclaim_notice_state IN ('NONE', 'SENDING', 'OPEN', 'CLOSED')) NOT VALID,
  ADD CONSTRAINT approval_request_reclaim_appeal_check CHECK ((reclaim_appeal_id IS NULL) = (reclaim_appeal_submitted_at IS NULL)) NOT VALID;
-- 5분 작업이 아직 끝나지 않은 예고만 훑는다
CREATE INDEX IF NOT EXISTS approval_request_reclaim_notice_idx ON approval_request (created_at) WHERE reclaim_notice_state IN ('NONE', 'SENDING', 'OPEN');
