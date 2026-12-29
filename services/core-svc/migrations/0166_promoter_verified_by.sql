-- SCR-065 사업자 확인을 누가 언제 했는지(ADR-0665, docs/data.md promoter).
-- 1) 누가: 새 칸이고 기본값이 없다. 이미 확인한 행은 NULL로 남는다(그때는 누가 했는지 남기지 않았다).
-- 2) 관제(core_ops)가 확인을 남기고 풀 수 있게 두 칸의 고치기를 준다. 0033·0068은 계약 칸과 판매자 7항목만 주었다.
--    파트너(core_partner)는 0040에서 칸을 골라 읽으므로 새 칸을 읽지 못하고, 두 칸을 고치지도 못한다.
ALTER TABLE "promoter" ADD COLUMN IF NOT EXISTS "verified_by" uuid;
--> statement-breakpoint
GRANT UPDATE ("verified_at", "verified_by") ON "promoter" TO core_ops;
