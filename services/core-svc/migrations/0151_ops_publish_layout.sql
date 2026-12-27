-- 판매 승인이 재승인 대기 좌석맵을 공개 판으로 옮기고, core-svc가 승인된 좌석맵을 구매 서버에 읽어 준다(ADR-0610 결정 1·4).
-- 권한만 더하므로 앞 판의 코드와 함께 돌아도 된다. 배치본 표에는 개인정보가 없다. 공용 템플릿(판매자가 없는 행)은 넣거나 지우지 못한다.
GRANT SELECT, INSERT, DELETE ON "section", "seat", "price_tier" TO core_ops;
--> statement-breakpoint
GRANT UPDATE ("canvas_width", "canvas_height", "stage_shapes", "layout_version", "published_version", "pending_layout", "template_venue_id", "auto_focus_x", "auto_focus_y") ON "venue" TO core_ops;
--> statement-breakpoint
CREATE POLICY "section_ops_insert" ON "section" FOR INSERT TO core_ops WITH CHECK (promoter_id is not null);
--> statement-breakpoint
CREATE POLICY "section_ops_delete" ON "section" FOR DELETE TO core_ops USING (promoter_id is not null);
--> statement-breakpoint
CREATE POLICY "seat_ops_insert" ON "seat" FOR INSERT TO core_ops WITH CHECK (promoter_id is not null);
--> statement-breakpoint
CREATE POLICY "seat_ops_delete" ON "seat" FOR DELETE TO core_ops USING (promoter_id is not null);
--> statement-breakpoint
CREATE POLICY "price_tier_ops_insert" ON "price_tier" FOR INSERT TO core_ops WITH CHECK (promoter_id is not null);
--> statement-breakpoint
CREATE POLICY "price_tier_ops_delete" ON "price_tier" FOR DELETE TO core_ops USING (promoter_id is not null);
--> statement-breakpoint
CREATE POLICY "venue_ops_update" ON "venue" FOR UPDATE TO core_ops USING (kind = 'LAYOUT') WITH CHECK (kind = 'LAYOUT');
