-- 매표소 단말기가 마지막으로 카드를 거절한 시각(ADR-0648, docs/features/payment.md §2.1). 거절은 결제를 끝내지 않아 상태는 UNKNOWN 그대로다.
ALTER TABLE "payment" ADD COLUMN "card_declined_at" timestamp with time zone;
