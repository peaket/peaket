-- 끝나지 않은 매표소 판매 알림을 파트너 알림함과 메일 원장에 더한다(ADR-0690, docs/data.md partner_inbox·partner_notification, notify §4.16·§4.17).
-- 넓히기만 하므로 옛 줄은 모두 맞고, 옛 판의 코드가 넣는 종류도 그대로 받는다. NOT VALID로 걸고 0175가 따로 검증한다(docs/devops.md §7.2).
-- 가운데 넷(PAYOUT_ACCOUNT_CHANGED부터 MERCH_RETURN_REQUESTED까지)은 0168이 더하는 종류다. 0168 뒤에 도는 이 파일이 목록을 통째로 바꾸므로 함께 적지 않으면 그 알림이 막힌다.
ALTER TABLE "partner_inbox" DROP CONSTRAINT IF EXISTS "partner_inbox_kind_check",
  ADD CONSTRAINT "partner_inbox_kind_check" CHECK ("kind" in ('SALE_REVIEW_APPROVED', 'SALE_REVIEW_REJECTED', 'SELLER_CHANGE_DECIDED', 'WEBHOOK_DELIVERY_FAILED', 'WEBHOOK_DISABLED', 'PAYOUT_POSTPONED', 'SETTLEMENT_NOTIFIED', 'PAYOUT_COMPLETED', 'EVENT_CANCELLATION_DECIDED', 'URGENT_NOTICE', 'PRODUCTION_IMAGE_TAKEN_DOWN', 'PRODUCTION_IMAGE_RESTORED', 'PAYOUT_ACCOUNT_CHANGED', 'PAYOUT_FAILED', 'PAYOUT_HELD', 'MERCH_RETURN_REQUESTED', 'BOX_OFFICE_UNSETTLED')) NOT VALID;
--> statement-breakpoint
ALTER TABLE "partner_notification" DROP CONSTRAINT IF EXISTS "partner_notification_kind_check",
  ADD CONSTRAINT "partner_notification_kind_check" CHECK ("kind" in ('PAYOUT_POSTPONED', 'URGENT_NOTICE', 'PAYOUT_ACCOUNT_CHANGED', 'PAYOUT_FAILED', 'PAYOUT_HELD', 'MERCH_RETURN_REQUESTED', 'BOX_OFFICE_UNSETTLED')) NOT VALID;
