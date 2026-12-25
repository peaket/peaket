-- 공연 등록 때 청소년 유해 공연인지 물은 답(ADR-0584). 해당하는 공연은 등록하지 않으므로 '해당 없음'이라고 답한 때만 남는다.
-- 묻기 전에 등록한 공연은 비어 있고, 관제가 판매 승인 때 확인한다.
ALTER TABLE "production" ADD COLUMN IF NOT EXISTS "youth_harmless_declared_at" timestamp with time zone;
