-- 0045가 NOT VALID로 넓힌 종류 검사를 옛 줄까지 검증한다(ADR-0524). 다른 트랜잭션이라 훑는 동안 정산서 쓰기를 막지 않는다(SHARE UPDATE EXCLUSIVE).
ALTER TABLE "statement_source" VALIDATE CONSTRAINT "statement_source_kind_check";
