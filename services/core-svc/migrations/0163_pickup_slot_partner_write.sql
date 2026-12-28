-- 파트너가 상품을 저장할 때 현장 수령 시간대를 함께 쓴다(ADR-0646). 상품이 자기 것일 때만 보이고 쓸 수 있다(product_stock과 같은 규칙, 0014).
GRANT SELECT, INSERT, UPDATE, DELETE ON pickup_slot TO core_partner;
--> statement-breakpoint
ALTER TABLE pickup_slot ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY pickup_slot_partner_tenant ON pickup_slot FOR ALL TO core_partner
  USING (EXISTS (SELECT 1 FROM product p WHERE p.id = pickup_slot.product_id))
  WITH CHECK (EXISTS (SELECT 1 FROM product p WHERE p.id = pickup_slot.product_id));
--> statement-breakpoint
CREATE POLICY pickup_slot_app_read ON pickup_slot FOR SELECT TO core_app USING (true);
