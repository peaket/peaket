-- 보전 표시의 대상에 회차의 입장 기록(ENTRY_RECORD), 자료 요청(DATA_REQUEST), 게시물 통보(NOTICE)를 더하고, 보전 표시를 원장 하나로 모은다(ADR-0586, 소유자 결정 D25-19·20·21·24).
-- 허용 값을 늘리기만 하므로 옛 줄은 모두 맞는다. 0121이 검증한다.
ALTER TABLE "retention_hold" DROP CONSTRAINT "retention_hold_target_kind_check";
--> statement-breakpoint
ALTER TABLE "retention_hold" ADD CONSTRAINT "retention_hold_target_kind_check" CHECK ("target_kind" IN ('ORDER', 'MERCH_ORDER', 'APPEAL', 'ENTRY_RECORD', 'DATA_REQUEST', 'NOTICE')) NOT VALID;
--> statement-breakpoint
-- 법정 기록마다 따로 두던 보류 칸은 이제 읽지 않는다. 값을 적으면 보전된 줄 알지만 지워지므로 적지 못하게 막는다.
-- 이미 적은 값이 있으면 0121에서 멈춘다. 그때는 그 요청에 화면에서 보전 표시를 걸고 칸을 비운 뒤 다시 돌린다. 칸은 다음 출시에 지운다.
ALTER TABLE "data_request" ADD CONSTRAINT "data_request_delete_hold_unused_check" CHECK ("delete_hold_ref" IS NULL) NOT VALID;
--> statement-breakpoint
ALTER TABLE "provision_ledger" ADD CONSTRAINT "provision_ledger_delete_hold_unused_check" CHECK ("delete_hold_ref" IS NULL) NOT VALID;
--> statement-breakpoint
ALTER TABLE "compliance_document" ADD CONSTRAINT "compliance_document_delete_hold_unused_check" CHECK ("delete_hold_ref" IS NULL) NOT VALID;
--> statement-breakpoint
-- 파기 역할이 새로 읽는 칸. 근거 문서 번호·까닭·건 사람은 읽지 못한다
GRANT SELECT ("id", "target_kind", "target_id", "status", "ended_at"), DELETE ON "retention_hold" TO ops_audit_purge;
--> statement-breakpoint
GRANT SELECT ("kind", "submitted_at", "updated_at") ON "data_request" TO ops_audit_purge;
--> statement-breakpoint
GRANT SELECT ("id", "status", "withdrawn_at") ON "takedown_notice" TO ops_audit_purge;
