-- F-06-5(W8-audit2b 몫 ②, 소유자 결정 2026-11-16 OPEN[43], ADR-0278): 관리 계정 개인정보 열람·내려받기 기록.
-- 정본: docs/data.md admin_data_access, docs/features/control-tower.md §7·C-T19,
-- docs/security/data-classification.md '관리자 시스템 접속기록', docs/security/internal-management-plan.md §4.5.
-- 행 넣기와 감사 체인 기록(ADMIN_DATA_ACCESS_RECORDED, payload는 행 해시만)을 같은 트랜잭션에 쓴다.
-- 접속지(source_ip)는 이 표에만 두고 감사 체인에 복사하지 않는다. 보존 끝은 occurred_at + 2년(UTC 달력)이다.
CREATE TABLE IF NOT EXISTS admin_data_access (
  id uuid PRIMARY KEY,
  admin_account_id uuid NOT NULL,
  actor_role text NOT NULL,
  promoter_id uuid,
  action text NOT NULL,
  target_kind text NOT NULL,
  event_id uuid,
  filter jsonb NOT NULL DEFAULT '{}'::jsonb,
  occurred_at timestamptz NOT NULL,
  reason text,
  target_count integer NOT NULL,
  format text,
  source_ip inet NOT NULL,
  source_service text NOT NULL,
  recorded_at timestamptz NOT NULL,
  retain_until timestamptz NOT NULL,
  CONSTRAINT admin_data_access_action_check CHECK (action IN ('LIST', 'DOWNLOAD', 'VIEW_UNMASKED', 'DATA_EXPORT')),
  CONSTRAINT admin_data_access_target_kind_check CHECK (target_kind IN ('ATTENDEE_LIST', 'SHIPPING_LIST', 'FAN_PROFILE', 'DATA_REQUEST')),
  CONSTRAINT admin_data_access_format_check CHECK (format IS NULL OR format IN ('CSV', 'XLSX', 'PDF')),
  CONSTRAINT admin_data_access_count_check CHECK (target_count >= 0),
  CONSTRAINT admin_data_access_shape_check CHECK (
    (action = 'LIST' AND reason IS NULL AND format IS NULL) OR
    (action = 'DOWNLOAD' AND reason IS NOT NULL AND format IS NOT NULL) OR
    action IN ('VIEW_UNMASKED', 'DATA_EXPORT')
  ),
  CONSTRAINT admin_data_access_attendee_check CHECK (target_kind <> 'ATTENDEE_LIST' OR (event_id IS NOT NULL AND promoter_id IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS admin_data_access_occurred_idx ON admin_data_access (occurred_at, id);
CREATE INDEX IF NOT EXISTS admin_data_access_account_idx ON admin_data_access (admin_account_id, occurred_at);
