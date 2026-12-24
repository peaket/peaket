-- 0078이 NOT VALID로 더한 긴급 요청 검사를 옛 줄까지 검증한다(SHARE UPDATE EXCLUSIVE라 쓰기를 막지 않는다).
ALTER TABLE data_request VALIDATE CONSTRAINT data_request_emergency_check;
