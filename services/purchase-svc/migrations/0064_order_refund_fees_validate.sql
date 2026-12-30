-- 0063이 건 CHECK를 확인한다. 쓰기를 막지 않는다.
ALTER TABLE "purchase_order" VALIDATE CONSTRAINT "purchase_order_refund_fees_check";
--> statement-breakpoint
ALTER TABLE "walkup_sale" VALIDATE CONSTRAINT "walkup_sale_refund_fees_check";
