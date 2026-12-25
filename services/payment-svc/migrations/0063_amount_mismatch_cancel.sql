-- 결제사가 승인한 금액이 주문과 달라 자동으로 취소를 보낸 시각(docs/features/payment.md §2 '금액이 다른 결제의 자동 취소', ADR-0565).
-- 취소를 부르기 전에 한 번만 쓴다. 값이 있으면 다시 부르지 않는다. 빈 칸을 더하는 일이라 표를 훑지 않는다(docs/devops.md §7.2).
ALTER TABLE "payment" ADD COLUMN "amount_mismatch_cancel_at" timestamp with time zone;
