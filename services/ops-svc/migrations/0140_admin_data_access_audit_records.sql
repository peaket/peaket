-- 감사 원장을 기간으로 내보낸 일을 법정 접속기록에 남긴다(ADR-0679): 대상 종류 AUDIT_RECORDS와 형식 JSON을 더한다.
-- 허용 값을 늘리기만 하므로 옛 행은 모두 맞고, 0141이 검증한다.
ALTER TABLE admin_data_access DROP CONSTRAINT admin_data_access_target_kind_check;
--> statement-breakpoint
ALTER TABLE admin_data_access ADD CONSTRAINT admin_data_access_target_kind_check
  CHECK (target_kind IN ('ATTENDEE_LIST', 'SHIPPING_LIST', 'FAN_PROFILE', 'DATA_REQUEST', 'FRAUD_CASE', 'RETENTION_HOLD', 'AUDIT_RECORDS')) NOT VALID;
--> statement-breakpoint
ALTER TABLE admin_data_access DROP CONSTRAINT admin_data_access_format_check;
--> statement-breakpoint
ALTER TABLE admin_data_access ADD CONSTRAINT admin_data_access_format_check
  CHECK (format IS NULL OR format IN ('CSV', 'XLSX', 'PDF', 'JSON')) NOT VALID;
