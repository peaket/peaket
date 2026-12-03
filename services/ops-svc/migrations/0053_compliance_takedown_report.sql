-- LCH-160 잔여(조치 결과서, G-11): 법정 원본 표 compliance_document에 서버가 만드는 통보 조치 결과서 종류 TAKEDOWN_REPORT를 더한다.
-- 정본: docs/features/control-tower.md §9 '게시물 차단 및 증적 생성', C-T16·C-T22. 형식은 [가정](ADR-0400 결정 5~7).
-- 표·권한은 그대로다(0047: ops_app은 SELECT·INSERT·UPDATE, 행 지우기 금지). 옛 행은 세 종류뿐이다. 큰 표를 잠그지 않게 NOT VALID로 걸고(새 행부터 검사), 옛 행 검증은 하지 않는다(purchase 0045와 같은 꼴).
ALTER TABLE "compliance_document" DROP CONSTRAINT IF EXISTS "compliance_document_kind_check";
--> statement-breakpoint
ALTER TABLE "compliance_document" ADD CONSTRAINT "compliance_document_kind_check"
  CHECK ("kind" in ('OFFICIAL_LETTER', 'COURT_WARRANT', 'SUBMISSION_FILE', 'TAKEDOWN_REPORT')) NOT VALID;
