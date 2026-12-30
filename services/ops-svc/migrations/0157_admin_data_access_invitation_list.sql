-- 파트너가 초대권 목록에서 손님 이름을 본 일을 법정 접속기록에 남긴다(ADR-0712 결정 8, POL-023): 대상 종류 INVITATION_LIST를 더한다.
-- 허용 값을 늘리기만 하므로 옛 행은 모두 맞고, 0158이 검증한다.
ALTER TABLE admin_data_access DROP CONSTRAINT admin_data_access_target_kind_check;
--> statement-breakpoint
ALTER TABLE admin_data_access ADD CONSTRAINT admin_data_access_target_kind_check
  CHECK (target_kind IN ('ATTENDEE_LIST', 'SHIPPING_LIST', 'FAN_PROFILE', 'DATA_REQUEST', 'FRAUD_CASE', 'RETENTION_HOLD', 'AUDIT_RECORDS', 'INVITATION_LIST')) NOT VALID;
