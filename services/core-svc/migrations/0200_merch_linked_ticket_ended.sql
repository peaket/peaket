-- 표가 취소된 부가 상품을 나중에라도 환급한다(ADR-0674 결정 6). 입금을 기다리는 주문은 표가 취소될 때 돌려줄 돈이 없으므로,
-- 표가 끝난 때를 항목에 적어 두고 결제가 끝나면 릴레이가 찾아 환급한다. 앞서 취소된 표의 항목은 비어 있다.
ALTER TABLE "merch_order_item" ADD COLUMN IF NOT EXISTS "linked_ticket_ended_at" timestamp with time zone;
