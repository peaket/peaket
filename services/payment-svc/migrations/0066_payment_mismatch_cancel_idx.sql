-- peaket:no-transaction
-- 자동 취소의 한 시간 상한 세기와 '확인하지 못함' 쓸기(ADR-0565). 취소를 보낸 결제만 들어 늘 작다.
-- 동시 생성은 트랜잭션 밖에서만 돈다(docs/devops.md §7.2). 끊겨 INVALID 인덱스가 남은 채 다시 돌면 IF NOT EXISTS가 그것을 건너뛰므로 먼저 지운다.
DROP INDEX CONCURRENTLY IF EXISTS "payment_mismatch_cancel_idx";
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "payment_mismatch_cancel_idx" ON "payment" USING btree ("amount_mismatch_cancel_at") WHERE "payment"."amount_mismatch_cancel_at" IS NOT NULL;
