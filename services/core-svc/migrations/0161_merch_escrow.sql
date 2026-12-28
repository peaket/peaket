-- 굿즈 택배 주문의 결제대금예치(ADR-0632, docs/data.md merch_order): 예치를 골랐는지 처음 읽은 때와 다음에 볼 때.
ALTER TABLE "merch_order"
  ADD COLUMN "escrow_checked_at" timestamp with time zone,
  ADD COLUMN "escrow_next_at" timestamp with time zone;
