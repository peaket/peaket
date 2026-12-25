-- 보전 표시를 보고 걸고 푸는 일을 법정 접속기록에 남긴다(ADR-0586): 대상 종류 RETENTION_HOLD를 더한다.
-- 조사 화면의 FRAUD_CASE는 0105(ADR-0578)가 더한 값이라 여기서도 받는다. 허용 값을 늘리기만 하므로 옛 행은 모두 맞고, 0112가 검증한다.
ALTER TABLE admin_data_access DROP CONSTRAINT admin_data_access_target_kind_check;
--> statement-breakpoint
ALTER TABLE admin_data_access ADD CONSTRAINT admin_data_access_target_kind_check
  CHECK (target_kind IN ('ATTENDEE_LIST', 'SHIPPING_LIST', 'FAN_PROFILE', 'DATA_REQUEST', 'FRAUD_CASE', 'RETENTION_HOLD')) NOT VALID;
