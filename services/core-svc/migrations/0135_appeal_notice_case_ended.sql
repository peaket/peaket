-- 소명 안내 기록은 사건이 끝날 때까지 둔다(소유자 결정 D25-8 다6, ADR-0585, docs/data.md fraud_appeal_notice, WAVE2-erasure-2026-12-25).
-- 끝났는지는 ops-svc가 보내는 사건 상태로 적는다. 모르는 행은 끝나지 않은 것으로 본다.
ALTER TABLE "fraud_appeal_notice" ADD COLUMN "case_ended" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
-- 굿즈 주문의 쓰지 않는 구매자 칸 둘(소유자 결정 다10). 옛 앱과 함께 돌 수 있게 칸은 다음 출시에서 지우고, 지금은 값을 넣지 못하게만 막는다(docs/devops.md §7.2).
ALTER TABLE "merch_order" ADD CONSTRAINT "merch_order_buyer_unused_check" CHECK ("buyer_name" IS NULL AND "buyer_phone" IS NULL) NOT VALID;
