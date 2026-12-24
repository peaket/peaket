-- 계정 입장 기기 영구 식별자(승인 설계 2026-12-19, ADR-0493 보완).
-- 브라우저 프로필이 보관하는 client_device_id로 같은 기기 행을 찾아 키만 교체한다.
-- 새로고침·저장소 정리로 키가 다시 만들어져도 계정 기기 목록에 같은 기기가 늘어나지 않게 한다.
ALTER TABLE account_admission_device ADD COLUMN IF NOT EXISTS client_device_id text;

CREATE UNIQUE INDEX IF NOT EXISTS account_admission_device_client_uq
  ON account_admission_device (account_id, client_device_id)
  WHERE revoked_at IS NULL AND client_device_id IS NOT NULL;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'account_admission_device_client_id_len') THEN
    ALTER TABLE account_admission_device
      ADD CONSTRAINT account_admission_device_client_id_len
      CHECK (client_device_id IS NULL OR char_length(client_device_id) BETWEEN 16 AND 64) NOT VALID;
  END IF;
END $$;

ALTER TABLE account_admission_device VALIDATE CONSTRAINT account_admission_device_client_id_len;
