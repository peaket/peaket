-- 공연 등록 정보 고치기(PATCH /v1/partner/productions/{productionId}, F-04-15·SCR-021 1단계, FR-022)의 core_partner 권한.
-- 0004는 production의 sale_review·pending_revision만, 0008은 sale_policy 계열만, 0034는 판매 승인 요청 칸만 UPDATE로 허용했다.
-- 이 경로는 공연명·장르·관람 연령·러닝타임·공연장·아티스트·다른 이름을 승인 이력과 상관없이 공개본에 바로 쓴다
-- (재승인 대상 아님: openapi updatePartnerProduction, docs/planning/03 §2.14 T7, ADR-0198 결정 1). 그래서 다음 칸만 더 준다.
-- 판매 승인 칸(sale_review·sale_approved_at)·변경분(pending_revision)·판매 정책·회차·이미지·좌석맵 권한은 넓히지 않는다.
GRANT UPDATE (title, genre, age_rating, running_minutes, place_id, requested_place, requested_artists, version) ON "production" TO core_partner;
--> statement-breakpoint
-- 아티스트 목록은 통째로 갈아 끼운다(넣기는 0004, 읽기는 0050에 있다. 지우기만 더한다).
GRANT DELETE ON "production_artist" TO core_partner;
--> statement-breakpoint
-- 다른 이름은 파트너가 적은(PARTNER) 살아 있는 행만 removed_at으로 내리고 새 이름을 넣는다(넣기는 0004에 있다).
-- UPDATE의 WHERE가 읽는 칸(target_kind·target_id·source·removed_at)에도 SELECT 권한이 필요하다. OPERATOR 행은 건드리지 않는다(ADR-0177).
GRANT SELECT (target_kind, target_id, source, removed_at), UPDATE (removed_at) ON "search_alias" TO core_partner;
