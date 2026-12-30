-- 0136이 NOT VALID로 바꾼 검사를 옛 줄까지 검증한다(ADR-0681). 다른 트랜잭션이라 훑는 동안 이의 처리를 막지 않는다(SHARE UPDATE EXCLUSIVE).
ALTER TABLE cs_case_dispatch VALIDATE CONSTRAINT cs_case_dispatch_call_check;
