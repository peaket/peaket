-- 현장 확인 결과 '부정 의심'·'판단 불가'를 CS 처리함 건으로 보낸 시각(GAT-310, ADR-0532 결정 1, docs/data.md gate_flag).
-- 비어 있고 결과가 SUSPECT·UNDETERMINED인 행이 보낼 행이다. 널 허용 칸이라 표를 다시 쓰지 않는다.
ALTER TABLE gate_flag ADD COLUMN IF NOT EXISTS case_opened_at timestamptz;
