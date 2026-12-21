-- 계정 입장 기기(승인 설계: 활성 1대 + 예비 2대, 계정당 최대 3대 [가정], docs/features/offline-gate.md §2).
-- 키는 브라우저가 만들고 공개키(33바이트)와 QR keyId(8바이트)만 둔다. 활성 기기는 계정에 하나뿐이다(부분 유니크).
-- 티켓별 유효 키는 기존 device_key에 내려가며, 활성 전환·삭제 시 같은 트랜잭션에서 device_key와 scanner_change를 맞춘다.
CREATE TABLE IF NOT EXISTS account_admission_device (
  device_id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  key_id bytea NOT NULL,
  public_key bytea NOT NULL,
  name text NOT NULL,
  platform text NOT NULL,
  active boolean NOT NULL DEFAULT false,
  created_at timestamp with time zone NOT NULL,
  last_used_at timestamp with time zone NOT NULL,
  revoked_at timestamp with time zone,
  CONSTRAINT account_admission_device_platform_check CHECK (platform IN ('mobile', 'tablet', 'desktop')),
  CONSTRAINT account_admission_device_key_id_len CHECK (octet_length(key_id) = 8),
  CONSTRAINT account_admission_device_public_key_len CHECK (octet_length(public_key) = 33),
  CONSTRAINT account_admission_device_name_len CHECK (char_length(name) BETWEEN 1 AND 60)
);

CREATE UNIQUE INDEX IF NOT EXISTS account_admission_device_active_uq
  ON account_admission_device (account_id) WHERE active AND revoked_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS account_admission_device_key_uq
  ON account_admission_device (account_id, key_id) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS account_admission_device_account_idx
  ON account_admission_device (account_id, revoked_at);
