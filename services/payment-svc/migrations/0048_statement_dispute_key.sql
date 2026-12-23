-- 이의 제기를 다시 보내면 처음 답을 준다(ADR-0524 결정 5, docs/api/guidelines.md §4, docs/data.md statement_dispute).
-- 이의를 낸 계정이 보낸 멱등 키를 이의 행에 함께 남긴다. 옛 이의는 비어 있고 채우지 않는다. 유일 인덱스는 0049가 만든다.
ALTER TABLE "statement_dispute" ADD COLUMN "idempotency_key" text;
