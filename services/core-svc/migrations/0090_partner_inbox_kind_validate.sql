-- 0089가 NOT VALID로 넓힌 종류 검사를 옛 줄까지 검증한다(ADR-0517). 다른 트랜잭션이라 훑는 동안 알림 넣기를 막지 않는다(SHARE UPDATE EXCLUSIVE).
ALTER TABLE "partner_inbox" VALIDATE CONSTRAINT "partner_inbox_kind_check";
