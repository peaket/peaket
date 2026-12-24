-- 기관 제공 대장(provision_ledger)의 보존 끝 파기(control-tower 14.2.7, FR-034, CLEANUP-ops-4-2026-12-25).
-- 통신사실확인자료는 제공한 날부터 7년, 통신이용자정보는 1년이다(docs/security/data-classification.md). 기한은 제출할 때 retain_until에 이미 적는다.
-- 진행 중인 수사·분쟁으로 보류한 행은 delete_hold_ref에 그 건의 ID가 있고, 지우지 않는다(command_actor.delete_hold_ref와 같은 뜻).
ALTER TABLE "provision_ledger" ADD COLUMN IF NOT EXISTS "delete_hold_ref" uuid;
--> statement-breakpoint
-- 지우기는 접속기록과 같은 전용 역할만 한다(0056). 고치기는 주지 않는다: 보류 표시를 파기 작업이 풀 수 없다. ops_app의 지우기는 0047이 이미 거뒀다.
GRANT SELECT, DELETE ON "provision_ledger" TO ops_audit_purge;
