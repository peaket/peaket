-- 상품 정산서를 계산한 뒤의 환급을 어디까지 훑었는지 적는 자리 PRODUCT_REFUND를 받는다(ADR-0538 결정 6, docs/data.md settlement_refund_scan).
-- 옛 줄은 새 검사를 만족한다. 훑기 없이 NOT VALID로 더하고 검증은 0051이 따로 한다(docs/devops.md §7.2).
ALTER TABLE "settlement_refund_scan" DROP CONSTRAINT IF EXISTS "settlement_refund_scan_name_check";--> statement-breakpoint
ALTER TABLE "settlement_refund_scan" ADD CONSTRAINT "settlement_refund_scan_name_check" CHECK ("settlement_refund_scan"."name" in ('EVENT_REFUND', 'PRODUCT_REFUND')) NOT VALID;
