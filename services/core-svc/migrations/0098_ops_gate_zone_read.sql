-- 관제가 입장 게이트 구역이 빠진 좌석맵을 찾고 승인 때 막는다(ADR-0554, docs/data.md section·seat).
-- 관제 역할은 구역·좌석 표를 읽지 못했다. 세는 데 쓰는 칸만 읽게 하고 쓰기 권한은 주지 않는다. 좌표와 등급은 열지 않는다.
GRANT SELECT ("venue_id", "section_key", "name", "sort_order", "gate_zone") ON "section" TO core_ops;
--> statement-breakpoint
GRANT SELECT ("venue_id", "section_key", "seat_index", "row_label", "number", "unavailable", "gate_zone") ON "seat" TO core_ops;
--> statement-breakpoint
CREATE POLICY "section_ops_read" ON "section" FOR SELECT TO core_ops USING (true);
--> statement-breakpoint
CREATE POLICY "seat_ops_read" ON "seat" FOR SELECT TO core_ops USING (true);
