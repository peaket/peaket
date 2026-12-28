-- 반품 환급이 법정 기한(받은 날부터 3영업일)을 넘겼는지 본 때(ADR-0630, docs/data.md merch_refund).
ALTER TABLE "merch_refund" ADD COLUMN "late_checked_at" timestamp with time zone;
