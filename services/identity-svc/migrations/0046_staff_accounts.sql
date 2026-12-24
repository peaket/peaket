-- 현장 스태프 계정을 팬 계정과 분리한다(ADR-0490, 2026-12-19).
-- account 행은 종류(kind)로 나누고, 스태프 로그인 수단은 팬 account_provider와 따로 둔다.
-- 기존 배정은 팬 계정에 묶여 있었으므로 모두 만료시키고, 파트너가 새 초대로 다시 받게 한다.
ALTER TABLE "account" ADD COLUMN "kind" text NOT NULL DEFAULT 'fan';
ALTER TABLE "account" ADD CONSTRAINT "account_kind_check" CHECK ("kind" IN ('fan', 'staff')) NOT VALID;
ALTER TABLE "account" VALIDATE CONSTRAINT "account_kind_check";

CREATE TABLE "staff_login_provider" (
  "account_id" uuid NOT NULL REFERENCES "account"("id"),
  "provider" text NOT NULL,
  "provider_user_id" text NOT NULL,
  "linked_at" timestamptz NOT NULL,
  "last_login_at" timestamptz,
  CONSTRAINT "staff_login_provider_pkey" PRIMARY KEY ("provider", "provider_user_id"),
  CONSTRAINT "staff_login_provider_provider_check" CHECK ("provider" IN ('kakao', 'naver', 'google'))
);
CREATE INDEX "staff_login_provider_account_idx" ON "staff_login_provider" ("account_id");

-- 기존 스태프 배정·활성 스캐너 세션을 끝낸다. 계정과 이메일·토큰은 새 초대를 받기 위해 비운다.
UPDATE "scanner_session" SET "terminated_at" = now() WHERE "terminated_at" IS NULL;
UPDATE "staff_assignment"
SET "status" = 'EXPIRED', "account_id" = NULL, "invite_email" = NULL, "invite_token_hash" = NULL
WHERE "status" IN ('INVITED', 'ASSIGNED');
