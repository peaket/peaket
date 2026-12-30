-- 파트너에게 새로 알리는 종류 넷: 정산 계좌 변경, 지급 실패, 지급 보류, 반품 요청(ADR-0682). 옛 줄의 검증은 0169가 한다
ALTER TABLE "partner_notification" DROP CONSTRAINT IF EXISTS "partner_notification_kind_check";
--> statement-breakpoint
ALTER TABLE "partner_notification" ADD CONSTRAINT "partner_notification_kind_check" CHECK ("kind" in ('PAYOUT_POSTPONED', 'URGENT_NOTICE', 'PAYOUT_ACCOUNT_CHANGED', 'PAYOUT_FAILED', 'PAYOUT_HELD', 'MERCH_RETURN_REQUESTED')) NOT VALID;
--> statement-breakpoint
ALTER TABLE "partner_inbox" DROP CONSTRAINT IF EXISTS "partner_inbox_kind_check";
--> statement-breakpoint
ALTER TABLE "partner_inbox" ADD CONSTRAINT "partner_inbox_kind_check" CHECK ("kind" in ('SALE_REVIEW_APPROVED', 'SALE_REVIEW_REJECTED', 'SELLER_CHANGE_DECIDED', 'WEBHOOK_DELIVERY_FAILED', 'WEBHOOK_DISABLED', 'PAYOUT_POSTPONED', 'SETTLEMENT_NOTIFIED', 'PAYOUT_COMPLETED', 'EVENT_CANCELLATION_DECIDED', 'URGENT_NOTICE', 'PRODUCTION_IMAGE_TAKEN_DOWN', 'PRODUCTION_IMAGE_RESTORED', 'PAYOUT_ACCOUNT_CHANGED', 'PAYOUT_FAILED', 'PAYOUT_HELD', 'MERCH_RETURN_REQUESTED')) NOT VALID;
