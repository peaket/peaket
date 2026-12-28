-- 단순 변심 반품에서 뺀 반품 배송비를 상품 정산서에 따로 한 줄로 싣는다(ADR-0539, ADR-0628, docs/features/settlement.md §4.5). 수수료를 떼지 않아 판매 대금과 나눈다.
ALTER TABLE "settlement_statement" ADD COLUMN "return_fee_amount" bigint DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "settlement_statement" ADD CONSTRAINT "settlement_statement_return_fee_check" CHECK ("settlement_statement"."return_fee_amount" >= 0) NOT VALID;
--> statement-breakpoint
ALTER TABLE "statement_source" DROP CONSTRAINT IF EXISTS "statement_source_kind_check";
--> statement-breakpoint
ALTER TABLE "statement_source" ADD CONSTRAINT "statement_source_kind_check" CHECK ("statement_source"."kind" in ('GROSS', 'REFUND', 'SHIPPING', 'RETURN_FEE')) NOT VALID;
