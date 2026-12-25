-- 조사 화면 열람을 법정 접속기록에 남긴다(ADR-0578, control-tower C-T63, 소유자 답 다12): 대상 종류 FRAUD_CASE를 더한다.
-- 허용 값을 늘리기만 하므로 옛 행은 모두 맞다. NOT VALID로 더해 긴 잠금 없이 새 행부터 보고, 옛 행은 0106이 검증한다.
-- 두 문장은 한 트랜잭션이라 검사가 없는 틈이 생기지 않는다.
ALTER TABLE admin_data_access DROP CONSTRAINT admin_data_access_target_kind_check;
--> statement-breakpoint
ALTER TABLE admin_data_access ADD CONSTRAINT admin_data_access_target_kind_check
  CHECK (target_kind IN ('ATTENDEE_LIST', 'SHIPPING_LIST', 'FAN_PROFILE', 'DATA_REQUEST', 'FRAUD_CASE')) NOT VALID;
