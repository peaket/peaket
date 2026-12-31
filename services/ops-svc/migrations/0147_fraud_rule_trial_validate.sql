-- 0146이 NOT VALID로 바꾼 두 검사를 옛 줄까지 검증한다(SHARE UPDATE EXCLUSIVE라 쓰기를 막지 않는다).
ALTER TABLE decision_record VALIDATE CONSTRAINT decision_record_trigger_stage_check;
--> statement-breakpoint
ALTER TABLE idempotency_record VALIDATE CONSTRAINT idempotency_record_operation_check;
