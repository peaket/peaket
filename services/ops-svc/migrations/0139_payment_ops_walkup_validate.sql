-- 0138이 NOT VALID로 바꾼 검사를 옛 줄까지 검증한다(ADR-0690). 다른 트랜잭션이라 훑는 동안 결제 도구 요청을 막지 않는다(SHARE UPDATE EXCLUSIVE).
ALTER TABLE payment_ops_action VALIDATE CONSTRAINT payment_ops_action_domain_check;
