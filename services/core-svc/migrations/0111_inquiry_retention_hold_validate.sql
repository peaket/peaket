-- 0110이 NOT VALID로 더한 보전 표시 검사를 옛 줄까지 검증한다(SHARE UPDATE EXCLUSIVE라 쓰기를 막지 않는다).
ALTER TABLE "inquiry" VALIDATE CONSTRAINT "inquiry_retention_hold_check";
