-- F-06-3 S1a 15시 미승인 만료의 첫 답 보존(payment-svc). 정본: docs/features/settlement.md §5.1, docs/data.md payout_batch.
-- 이미 EXPIRED인 묶음을 다시 불러도 처음 미룬 지급일을 그대로 주도록 만료 트랜잭션만 쓰는 새 nullable 칸 두 개. backfill은 없다.
ALTER TABLE "payout_batch" ADD COLUMN IF NOT EXISTS "postponed_payout_date" date;--> statement-breakpoint
ALTER TABLE "payout_batch_audit" ADD COLUMN IF NOT EXISTS "postponed_payout_date" date;
