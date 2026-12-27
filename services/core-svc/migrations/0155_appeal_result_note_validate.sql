-- 0154가 NOT VALID로 더한 검사를 옛 줄까지 검증한다(ADR-0625). 다른 트랜잭션이라 훑는 동안 소명 쓰기를 막지 않는다(SHARE UPDATE EXCLUSIVE).
ALTER TABLE "appeal" VALIDATE CONSTRAINT "appeal_result_note_check";
