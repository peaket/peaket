-- 0120이 NOT VALID로 더한 검사를 옛 줄까지 검증한다(SHARE UPDATE EXCLUSIVE라 쓰기를 막지 않는다).
ALTER TABLE "retention_hold" VALIDATE CONSTRAINT "retention_hold_target_kind_check";
--> statement-breakpoint
ALTER TABLE "data_request" VALIDATE CONSTRAINT "data_request_delete_hold_unused_check";
--> statement-breakpoint
ALTER TABLE "provision_ledger" VALIDATE CONSTRAINT "provision_ledger_delete_hold_unused_check";
--> statement-breakpoint
ALTER TABLE "compliance_document" VALIDATE CONSTRAINT "compliance_document_delete_hold_unused_check";
