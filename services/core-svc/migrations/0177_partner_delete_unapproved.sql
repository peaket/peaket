-- 판매 승인을 받은 적이 없는 공연과 회차를 파트너가 지운다(docs/planning/03 §2.14 T13, ADR-0696).
-- 승인된 적이 있는 줄은 코드가 틀려도 지워지지 않게 행 보안으로 한 번 더 막는다. 다른 파트너의 줄은 이미 있는 테넌트 정책이 막는다.
SET LOCAL lock_timeout = '3s';
--> statement-breakpoint
GRANT DELETE ON "production", "event", "venue", "sale_eligibility_upload" TO core_partner;
--> statement-breakpoint
CREATE POLICY production_partner_delete_unapproved ON production AS RESTRICTIVE FOR DELETE TO core_partner
  USING (sale_approved_at IS NULL);
--> statement-breakpoint
CREATE POLICY event_partner_delete_unapproved ON event AS RESTRICTIVE FOR DELETE TO core_partner
  USING (EXISTS (SELECT 1 FROM production p WHERE p.id = event.production_id AND p.sale_approved_at IS NULL));
--> statement-breakpoint
-- 배치본은 회차를 모두 지운 뒤에만 지워진다(event의 외래키). 배치본에는 모든 동작을 여는 정책이 없어 지우기 정책을 따로 둔다
CREATE POLICY venue_partner_delete ON venue FOR DELETE TO core_partner
  USING (promoter_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
