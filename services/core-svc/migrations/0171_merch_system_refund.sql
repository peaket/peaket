-- 우리가 시작하는 굿즈 환급(ADR-0674): 회차 취소, 표 취소, 판매자 공급 곤란. 값만 늘리므로 앞 판의 파드도 그대로 돈다.
-- 제약은 NOT VALID로 바꾸고 따로 확인해 표 전체를 읽는 동안 쓰기를 막지 않는다(docs/devops.md §7.2).
SET LOCAL lock_timeout = '3s';--> statement-breakpoint
ALTER TABLE "merch_order_item" DROP CONSTRAINT "merch_order_item_cancel_reason_check";--> statement-breakpoint
ALTER TABLE "merch_order_item" ADD CONSTRAINT "merch_order_item_cancel_reason_check" CHECK ("merch_order_item"."cancel_reason" in ('UNCLAIMED', 'USER_CANCEL', 'EVENT_CANCELLED', 'TICKET_CANCELLED', 'SELLER_UNAVAILABLE')) NOT VALID;--> statement-breakpoint
ALTER TABLE "merch_refund" DROP CONSTRAINT "merch_refund_kind_check";--> statement-breakpoint
ALTER TABLE "merch_refund" ADD CONSTRAINT "merch_refund_kind_check" CHECK ("merch_refund"."kind" in ('UNCLAIMED', 'USER_CANCEL', 'RETURN', 'SYSTEM')) NOT VALID;--> statement-breakpoint
ALTER TABLE "merch_order_item" VALIDATE CONSTRAINT "merch_order_item_cancel_reason_check";--> statement-breakpoint
ALTER TABLE "merch_refund" VALIDATE CONSTRAINT "merch_refund_kind_check";
