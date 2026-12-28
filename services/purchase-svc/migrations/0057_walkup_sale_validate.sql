-- 0055가 NOT VALID로 더한 검사를 옛 줄까지 검증한다(ADR-0648). 다른 트랜잭션이라 훑는 동안 좌석 판매를 막지 않는다(SHARE UPDATE EXCLUSIVE, docs/devops.md §7.2).
ALTER TABLE "seat_sale" VALIDATE CONSTRAINT "seat_sale_channel_account_check";
