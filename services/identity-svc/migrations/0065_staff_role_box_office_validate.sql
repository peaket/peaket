-- 0064가 NOT VALID로 넓힌 역할 검사를 옛 줄까지 검증한다(SHARE UPDATE EXCLUSIVE라 쓰기를 막지 않는다).
ALTER TABLE "staff_assignment" VALIDATE CONSTRAINT "staff_assignment_role_check";--> statement-breakpoint
ALTER TABLE "scanner_session" VALIDATE CONSTRAINT "scanner_session_role_check";
