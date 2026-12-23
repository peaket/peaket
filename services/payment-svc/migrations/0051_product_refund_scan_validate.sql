-- 0050이 NOT VALID로 넓힌 이름 검사를 옛 줄까지 검증한다(ADR-0538).
ALTER TABLE "settlement_refund_scan" VALIDATE CONSTRAINT "settlement_refund_scan_name_check";
