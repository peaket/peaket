-- 파트너 긴급 공지 종류를 알림함과 메일 원장에 더한다(SCR-062, ADR-0518, docs/data.md partner_inbox·partner_notification, notify §4.16·§4.17).
-- 넓히기만 하므로 옛 줄은 모두 새 검사를 만족하고, 옛 판의 코드가 넣는 종류도 그대로 받는다.
-- 표를 잠그고 훑지 않게 NOT VALID로 더한다. 검증은 0092가 따로 한다(docs/devops.md §7.2).
ALTER TABLE "partner_inbox" DROP CONSTRAINT IF EXISTS "partner_inbox_kind_check";
--> statement-breakpoint
ALTER TABLE "partner_inbox" ADD CONSTRAINT "partner_inbox_kind_check" CHECK ("kind" in ('SALE_REVIEW_APPROVED', 'SALE_REVIEW_REJECTED', 'SELLER_CHANGE_DECIDED', 'WEBHOOK_DELIVERY_FAILED', 'WEBHOOK_DISABLED', 'PAYOUT_POSTPONED', 'SETTLEMENT_NOTIFIED', 'PAYOUT_COMPLETED', 'EVENT_CANCELLATION_DECIDED', 'URGENT_NOTICE')) NOT VALID;
--> statement-breakpoint
ALTER TABLE "partner_notification" DROP CONSTRAINT IF EXISTS "partner_notification_kind_check";
--> statement-breakpoint
ALTER TABLE "partner_notification" ADD CONSTRAINT "partner_notification_kind_check" CHECK ("kind" in ('PAYOUT_POSTPONED', 'URGENT_NOTICE')) NOT VALID;
