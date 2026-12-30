-- 살 때 적용되던 판매자의 취소 공제율 구간(ADR-0695, docs/data.md purchase_order.refund_fees·walkup_sale.refund_fees).
-- 비었으면 POL-032 기본 공제표다. 이 칸이 생기기 전의 주문은 모두 비어 있어 기본표로 환불한다.
-- 새 칸은 비어 있어 CHECK 확인이 바로 끝나지만, 큰 표를 오래 잠그지 않게 NOT VALID로 걸고 0064에서 확인한다.
SET LOCAL lock_timeout = '3s';
--> statement-breakpoint
ALTER TABLE "purchase_order" ADD COLUMN "refund_fees" jsonb;
--> statement-breakpoint
ALTER TABLE "walkup_sale" ADD COLUMN "refund_fees" jsonb;
--> statement-breakpoint
ALTER TABLE "purchase_order" ADD CONSTRAINT "purchase_order_refund_fees_check" CHECK (jsonb_typeof("purchase_order"."refund_fees") = 'array') NOT VALID;
--> statement-breakpoint
ALTER TABLE "walkup_sale" ADD CONSTRAINT "walkup_sale_refund_fees_check" CHECK (jsonb_typeof("walkup_sale"."refund_fees") = 'array') NOT VALID;
