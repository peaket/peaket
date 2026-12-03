-- 출연진(production_artist)의 파트너 행 보안(ADR-0241 결정 3·4와 2026-12-04 보충, docs/security/authz-matrix.md §3.3, CIFIX-2 계획 2.8).
-- 0050이 core_partner에 SELECT를, 0060이 DELETE를 줬는데 이 표에 행 보안이 없어 다른 파트너 공연(승인 전 포함)의 출연진을 읽고 지울 수 있었다.
-- 하위 자원은 부모 공연의 promoter_id로 판정한다: 파트너는 자기 테넌트 공연의 출연진만 읽고·넣고·지운다(권한 자체는 0004·0050·0060 그대로).
-- 공연(production)을 읽는 하위 질의도 core_partner의 production 행 보안을 지나므로 자기 테넌트 공연만 보인다.
-- 다른 역할은 지금 권한대로 둔다: core_app은 전체 읽기(0004), core_ops는 판매 승인의 읽기·넣기(0050). 0006 production_image와 같은 꼴이다.
-- 검색 원본 함수(search_document_source_at)는 SECURITY DEFINER로 소유자 권한이라 행 보안의 영향을 받지 않는다.
ALTER TABLE production_artist ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
-- 값을 걸지 않으면 NULL, 앞 트랜잭션이 걸었던 연결이면 빈 문자열이라 nullif로 NULL로 바꾼다(둘 다 0건, authz-matrix §5.3)
CREATE POLICY production_artist_partner_tenant ON production_artist FOR ALL TO core_partner
  USING (EXISTS (
    SELECT 1 FROM production p
    WHERE p.id = production_artist.production_id AND p.promoter_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM production p
    WHERE p.id = production_artist.production_id AND p.promoter_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  ));
--> statement-breakpoint
CREATE POLICY production_artist_app_read ON production_artist FOR SELECT TO core_app USING (true);
--> statement-breakpoint
CREATE POLICY production_artist_ops ON production_artist FOR ALL TO core_ops USING (true) WITH CHECK (true);
