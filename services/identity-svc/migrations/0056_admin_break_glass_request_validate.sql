-- 0055가 NOT VALID로 넓힌 종류 검사를 옛 줄까지 검증한다(SHARE UPDATE EXCLUSIVE라 쓰기를 막지 않는다).
ALTER TABLE "admin_account_request" VALIDATE CONSTRAINT "admin_account_request_kind_check";
