-- F-09-6 초대 수락을 마친 때(admin_account.invitation_accepted_at). 2026-12-01 데모에서 이 칸이 없어
-- 파트너 로그인 1단계가 42703(column does not exist)으로 500이 났다. 0039/0041 마이그레이션을 0041로 옮길 때
-- 이 줄이 빠졌고, 스키마(src/modules/admin/adapters/db/schema.ts)와 로그인 조회는 이 칸을 쓴다.
ALTER TABLE "admin_account" ADD COLUMN IF NOT EXISTS "invitation_accepted_at" timestamptz;
