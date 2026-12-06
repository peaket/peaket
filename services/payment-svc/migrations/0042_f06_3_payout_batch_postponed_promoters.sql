-- F-06-3 S1b 15시 미승인 만료가 실제로 지급을 미룬 판매자 목록(payment-svc). 정본: docs/features/settlement.md §5.1, docs/data.md payout_batch.
-- 만료 트랜잭션만 쓰는 nullable jsonb 한 칸. 옛 EXPIRED 행은 null로 읽고(빈 목록), backfill·제약은 없다.
ALTER TABLE "payout_batch" ADD COLUMN IF NOT EXISTS "postponed_promoter_ids" jsonb;
