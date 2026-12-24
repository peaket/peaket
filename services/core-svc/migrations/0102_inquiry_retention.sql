-- 법률 결정 7(ADR-0551): 닫힌 문의의 보관을 계약·환불 5년, 불만·분쟁 3년, 나머지 1년으로 나눈다.
-- 이미 닫힌 행은 모두 3년으로 적혀 있다. 주문에 이어졌거나 갈래가 분명하지 않은 문의는 5년으로 늘린다. 줄이는 행은 없다.
UPDATE "inquiry" SET "purge_at" = "closed_at" + interval '5 years'
 WHERE "status" = 'CLOSED' AND ("order_ref" IS NOT NULL OR "category" NOT IN ('AUTOMATED_DECISION', 'SELLER_DISPUTE', 'MODERATION_APPEAL', 'RESALE_POST_REPORT'));
