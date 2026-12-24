-- 문의 보전 표시와 보관 기간이 지난 문의 지우기의 권한(ADR-0551 결정 5·6, 정비 일 inquiry-retention).
-- 보전 표시가 있으면 purge_at이 지나도 지우지 않는다. NULL 허용 칸이라 표를 다시 쓰지 않는다.
ALTER TABLE "inquiry" ADD COLUMN IF NOT EXISTS "retention_hold" text;
--> statement-breakpoint
ALTER TABLE "inquiry" ADD COLUMN IF NOT EXISTS "retention_hold_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "inquiry" ADD CONSTRAINT "inquiry_retention_hold_check"
  CHECK (("retention_hold" IS NULL) = ("retention_hold_at" IS NULL) AND ("retention_hold" IS NULL OR "retention_hold" IN ('DISPUTE', 'INVESTIGATION'))) NOT VALID;
--> statement-breakpoint
-- 정비 역할은 지울지 판단하는 칸만 읽는다. 제목·계정·본문은 읽지 못한다. 기록(inquiry_message)은 외래 키가 함께 지운다.
GRANT SELECT ("id", "category", "order_ref", "status", "closed_at", "purge_at", "retention_hold"), DELETE ON "inquiry" TO core_maintenance;
