-- 0105가 NOT VALID로 더한 대상 종류 검사를 옛 줄까지 검증한다(SHARE UPDATE EXCLUSIVE라 쓰기를 막지 않는다).
ALTER TABLE admin_data_access VALIDATE CONSTRAINT admin_data_access_target_kind_check;
