-- 0060이 NOT VALID로 넓힌 종류 검사를 옛 줄까지 검증한다(SHARE UPDATE EXCLUSIVE라 쓰기를 막지 않는다).
ALTER TABLE "consent" VALIDATE CONSTRAINT "consent_kind_check";
