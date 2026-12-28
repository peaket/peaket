-- 번호까지 확인한 본인확인(CONTACT)을 마지막으로 마친 때와, 유효기간(1년)이 끝나 간다고 알린 때(ADR-0631). 기본값 없는 null 칸이라 표를 다시 쓰지 않는다.
ALTER TABLE "identity_verification" ADD COLUMN "contact_verified_at" timestamp with time zone, ADD COLUMN "renewal_notified_at" timestamp with time zone;
