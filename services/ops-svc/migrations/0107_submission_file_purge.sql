-- 기관에 낸 제출 파일의 보존 끝 파기(ADR-0579, FR-034, 소유자 답 다9). 기한은 제공 대장과 같다: 통신사실확인자료 7년, 통신이용자정보 1년.
-- 보류 표시는 대장(provision_ledger.delete_hold_ref)이나 이 칸에 건다. 이 칸은 대장이 아직 없는(제출하지 않은) 파일에도 걸 수 있다.
ALTER TABLE "compliance_document" ADD COLUMN IF NOT EXISTS "delete_hold_ref" uuid;
--> statement-breakpoint
-- 지우기는 대장과 같은 전용 역할만 한다(0086). 고치기는 주지 않는다: 보류 표시를 파기 작업이 풀 수 없다.
GRANT SELECT, DELETE ON "compliance_document" TO ops_audit_purge;
--> statement-breakpoint
-- 기한을 읽는 칸만 준다. 요청 대상자·목적 같은 칸은 보이지 않는다.
GRANT SELECT ("id", "retain_until") ON "data_request" TO ops_audit_purge;
