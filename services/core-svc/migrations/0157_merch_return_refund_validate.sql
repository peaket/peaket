-- 0156이 NOT VALID로 더한 검사를 옛 줄까지 검증한다. 다른 트랜잭션이라 훑는 동안 주문을 막지 않는다.
ALTER TABLE "merch_order_item" VALIDATE CONSTRAINT "merch_order_item_return_fee_check";
--> statement-breakpoint
ALTER TABLE "merch_refund" VALIDATE CONSTRAINT "merch_refund_return_fee_check";
