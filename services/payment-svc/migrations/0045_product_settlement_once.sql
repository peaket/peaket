-- 상품 정산서의 항목과 처음 배송비를 정산서 전체에서 한 번만 싣는다(ADR-0524 결정 4, docs/data.md statement_source, docs/features/settlement.md §4.5).
-- kind에 SHIPPING(그 정산서가 실은 주문의 배송비)을 더하고, 유일 제약(0046)을 상품 줄에만 걸 is_product를 더한다. 기본값이 상수라 표를 다시 쓰지 않는다.
-- 옛 줄은 모두 새 검사를 만족한다. 표를 잠그고 훑지 않게 NOT VALID로 더하고 검증은 0047이 따로 한다(docs/devops.md §7.2).
ALTER TABLE "statement_source" ADD COLUMN "is_product" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "statement_source" DROP CONSTRAINT IF EXISTS "statement_source_kind_check";--> statement-breakpoint
ALTER TABLE "statement_source" ADD CONSTRAINT "statement_source_kind_check" CHECK ("statement_source"."kind" in ('GROSS', 'REFUND', 'SHIPPING')) NOT VALID;
