-- 0093이 NOT VALID로 넓힌 작업 검사를 옛 줄까지 검증한다(ADR-0524). 다른 트랜잭션이라 훑는 동안 멱등 기록 쓰기를 막지 않는다(SHARE UPDATE EXCLUSIVE).
ALTER TABLE "idempotency_record" VALIDATE CONSTRAINT "idempotency_record_operation_check";
