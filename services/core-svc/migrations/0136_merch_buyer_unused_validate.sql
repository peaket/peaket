-- 값이 든 옛 주문이 하나라도 있으면 여기서 멈춘다(다10). 그 값을 옮길지 지울지는 사람이 정한다.
ALTER TABLE "merch_order" VALIDATE CONSTRAINT "merch_order_buyer_unused_check";
