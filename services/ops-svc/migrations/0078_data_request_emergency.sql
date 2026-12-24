-- 법률 결정 2(ADR-0549): 법원 허가서 없이 온 긴급 통신사실확인 요청의 구분·확인과 폐기 요구 기록.
-- NULL 허용 칸이라 표를 다시 쓰지 않는다. data_request의 권한은 표 단위(0047)라 새 권한이 필요 없다.
-- 검사 제약은 NOT VALID로 더해 긴 잠금 없이 새 행부터 막는다. 옛 행은 모두 NULL이다.
ALTER TABLE data_request ADD COLUMN IF NOT EXISTS emergency jsonb;
--> statement-breakpoint
ALTER TABLE data_request ADD CONSTRAINT data_request_emergency_check
  CHECK (emergency IS NULL OR (kind = 'CDR' AND emergency ->> 'basis' IN ('LIFE_THREAT', 'OTHER'))) NOT VALID;
