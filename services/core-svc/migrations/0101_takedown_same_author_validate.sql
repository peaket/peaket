-- 0100이 NOT VALID로 넓힌 까닭 검사를 옛 줄까지 검증한다(SHARE UPDATE EXCLUSIVE라 쓰기를 막지 않는다).
ALTER TABLE "takedown_action" VALIDATE CONSTRAINT "takedown_action_reason_check";
