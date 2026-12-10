-- F-10-1 T2(IR-02): 홈 피드 질의가 search_document를 전체 정렬하지 않게 색인을 더한다(0058은 고치지 않는다).
-- 홈은 오픈 예정 10·판매 중 9를 SQL LIMIT으로 자르고, 공연장 줄은 (sale_status, place_id)만 읽어 집계한다.
-- 질의·실행 계획·비용은 docs/review/plans/F-10-1.md §17에 있다.
CREATE INDEX "search_document_upcoming_idx" ON "search_document" USING btree ("sale_status","next_open_at","production_id");
--> statement-breakpoint
CREATE INDEX "search_document_on_sale_idx" ON "search_document" USING btree ("sale_status","sale_ends_at","production_id");
--> statement-breakpoint
CREATE INDEX "search_document_places_idx" ON "search_document" USING btree ("place_id") INCLUDE ("place_name") WHERE "sale_status" in ('UPCOMING', 'ON_SALE', 'ALL_HELD');
