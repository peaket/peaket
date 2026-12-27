-- 예매 제한 기록의 3년을 탈퇴한 날부터 세기 위해, 그 계정이 탈퇴한 때를 적는다(ADR-0627, docs/data.md §6 '예매 제한 기록').
-- 비어 있으면 탈퇴하지 않은 계정이고, 전처럼 제한이 끝난 날부터 센다.
ALTER TABLE "booking_restriction" ADD COLUMN IF NOT EXISTS "account_withdrawn_at" timestamp with time zone;
--> statement-breakpoint
GRANT SELECT ("account_withdrawn_at") ON "booking_restriction" TO ops_maintenance;
