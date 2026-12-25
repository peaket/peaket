-- peaket:no-transaction
-- 승인 중인 채 1시간이 지난 결제를 찾는다(소유자 결정 D25-8 라4, docs/features/payment.md §2). 승인 중인 행은 늘 적어 부분 인덱스가 작다.
-- 동시 생성은 트랜잭션 밖에서만 돈다(docs/devops.md §7.2). 끊겨 INVALID 인덱스가 남은 채 다시 돌면 IF NOT EXISTS가 그것을 건너뛰므로 먼저 지운다.
DROP INDEX CONCURRENTLY IF EXISTS "payment_accepted_status_changed_idx";
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "payment_accepted_status_changed_idx" ON "payment" USING btree ("status_changed_at") WHERE "payment"."status" = 'ACCEPTED';
