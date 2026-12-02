-- F-07-9 T2(T1 구현): 판매자 정보 변경 요청의 운영자 검토(승인·반려, SCR-065 판매자 정보 탭).
-- 1) 누가·왜 결정했는지 seller_profile_change에 남긴다. 언제는 decided_at, 전후 값은 promoter와 changes jsonb에 있다.
--    서비스는 바뀐 칸의 전후 값과 사유를 구조화 로그(event=seller_profile_change_decided)로도 남긴다. 계좌번호는 이 흐름에 없다.
-- 2) 관제(core_ops)가 승인 때 promoter의 판매자 7항목을 덮을 수 있게 칸 단위 UPDATE를 준다.
--    0033은 계약 칸(commission_rate_bp·pending_contract_approval_id)만 주었고, 0066도 seller_profile_change 권한만 주었다.
ALTER TABLE "seller_profile_change" ADD COLUMN IF NOT EXISTS "decided_by" uuid;
--> statement-breakpoint
ALTER TABLE "seller_profile_change" ADD COLUMN IF NOT EXISTS "decision_reason" text;
--> statement-breakpoint
GRANT UPDATE ("legal_name", "representative", "address", "phone", "email", "business_reg_no", "mail_order_report_no") ON "promoter" TO core_ops;
