-- peaket:no-transaction
-- 끝난 웹훅 발송 행을 끝난 차례로 훑는다(정비 webhook-delivery-purge, ADR-0564).
-- 동시 생성은 트랜잭션 밖에서만 돈다(docs/devops.md §7.2). 끊겨 INVALID 인덱스가 남은 채 다시 돌면 IF NOT EXISTS가 그것을 건너뛰므로 먼저 지운다.
DROP INDEX CONCURRENTLY IF EXISTS "webhook_delivery_finished_idx";
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "webhook_delivery_finished_idx" ON "webhook_delivery" USING btree ("finished_at") WHERE "finished_at" is not null;
