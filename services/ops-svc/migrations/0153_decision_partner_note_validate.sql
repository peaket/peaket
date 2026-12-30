-- 0152의 두 검사를 지난 행까지 확인한다. VALIDATE는 읽기와 쓰기를 막지 않는다(docs/devops.md §7.2)
ALTER TABLE decision_record VALIDATE CONSTRAINT decision_record_partner_note_check;
--> statement-breakpoint
ALTER TABLE idempotency_record VALIDATE CONSTRAINT idempotency_record_operation_check;
