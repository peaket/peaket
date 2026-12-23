-- peaket:no-transaction
-- 한 계정의 같은 멱등 키는 이의 하나에만 쓴다(ADR-0524 결정 5). 다시 보낸 요청이 처음 이의를 찾을 때도 쓴다.
-- 동시 생성은 트랜잭션 밖에서만 돈다(docs/devops.md §7.2). 끊겨 INVALID 인덱스가 남은 채 다시 돌면 IF NOT EXISTS가 그것을 건너뛰므로 먼저 지운다.
DROP INDEX CONCURRENTLY IF EXISTS "statement_dispute_submitter_key_uidx";
--> statement-breakpoint
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "statement_dispute_submitter_key_uidx" ON "statement_dispute" USING btree ("submitted_by", "idempotency_key") WHERE "idempotency_key" is not null;
