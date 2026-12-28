-- 반품 환급·분쟁·지연과 반품 배송비 정산(ADR-0628, ADR-0539, docs/data.md merch_order_item·merch_refund).
ALTER TABLE "merch_order_item"
  ADD COLUMN "return_fee" integer,
  ADD COLUMN "return_accepted_at" timestamp with time zone,
  ADD COLUMN "return_case_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "merch_refund"
  ADD COLUMN "return_fee" integer DEFAULT 0 NOT NULL,
  ADD COLUMN "return_fee_statement_id" uuid;
--> statement-breakpoint
ALTER TABLE "merch_order_item" ADD CONSTRAINT "merch_order_item_return_fee_check" CHECK ("merch_order_item"."return_fee" is null or "merch_order_item"."return_fee" >= 0) NOT VALID;
--> statement-breakpoint
ALTER TABLE "merch_refund" ADD CONSTRAINT "merch_refund_return_fee_check" CHECK ("merch_refund"."return_fee" >= 0 and ("merch_refund"."return_fee" = 0 or "merch_refund"."kind" = 'RETURN')) NOT VALID;
