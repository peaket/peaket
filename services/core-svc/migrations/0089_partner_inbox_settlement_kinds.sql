-- 파트너 알림함 종류 셋을 더한다: 정산서 통지·지급 완료·회차 취소 판정(SCR-062, ADR-0517, docs/data.md partner_inbox, notify §4.17).
-- 넓히기만 하므로 옛 줄은 모두 새 검사를 만족하고, 옛 판의 코드가 넣는 종류도 그대로 받는다.
-- 표를 잠그고 훑지 않게 NOT VALID로 더한다. 검증은 0090이 따로 한다(docs/devops.md §7.2).
ALTER TABLE "partner_inbox" DROP CONSTRAINT IF EXISTS "partner_inbox_kind_check";
--> statement-breakpoint
ALTER TABLE "partner_inbox" ADD CONSTRAINT "partner_inbox_kind_check" CHECK ("kind" in ('SALE_REVIEW_APPROVED', 'SALE_REVIEW_REJECTED', 'SELLER_CHANGE_DECIDED', 'WEBHOOK_DELIVERY_FAILED', 'WEBHOOK_DISABLED', 'PAYOUT_POSTPONED', 'SETTLEMENT_NOTIFIED', 'PAYOUT_COMPLETED', 'EVENT_CANCELLATION_DECIDED')) NOT VALID;
