-- 0128이 NOT VALID로 더한 검사를 옛 줄까지 검증한다(ADR-0625). 다른 트랜잭션이라 훑는 동안 소명 접수를 막지 않는다(SHARE UPDATE EXCLUSIVE).
ALTER TABLE appeal_account VALIDATE CONSTRAINT appeal_account_source_check;
ALTER TABLE appeal_account VALIDATE CONSTRAINT appeal_account_result_check;
