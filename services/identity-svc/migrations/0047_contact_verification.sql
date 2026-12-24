-- 주문서의 [휴대폰 인증] 목적 CONTACT를 더한다(ADR-0503, 2026-12-21).
-- VERIFIED로 끝나면 기관이 준 번호를 account.phone에 쓰고 휴대폰 번호 수집 동의(PRIVACY_PHONE)를 남긴다(표 구조는 그대로다).
ALTER TABLE "verification_attempt" DROP CONSTRAINT IF EXISTS "verification_attempt_purpose_check";--> statement-breakpoint
ALTER TABLE "verification_attempt" ADD CONSTRAINT "verification_attempt_purpose_check" CHECK ("purpose" in ('FIRST', 'REVERIFY', 'MINOR_CONTRACT', 'BOOTH', 'CONTACT')) NOT VALID;--> statement-breakpoint
ALTER TABLE "verification_attempt" VALIDATE CONSTRAINT "verification_attempt_purpose_check";
