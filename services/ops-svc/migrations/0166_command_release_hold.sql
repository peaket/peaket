-- 입장 일시정지(명령 2)를 끝날 시각에 열지 못한 까닭(ADR-0721, docs/data.md ops_command). {"sinceMs", "problems": [{"key", "status"}]}
-- NULL이면 아직 끝날 시각이 아니거나 정상으로 열렸다. 늘리면 비운다
ALTER TABLE ops_command ADD COLUMN IF NOT EXISTS release_hold jsonb;
