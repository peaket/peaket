-- F-07-3 남은 T1: 판매자 정보 변경 요청 표와 관제 다른 이름/공연장 고치기의 판(version).
-- 1) seller_profile_change: 파트너 관리자가 낸 판매자 정보 변경 요청 한 건. 검토 중(IN_REVIEW) 요청은 파트너마다 하나다.
--    지금 값은 promoter에 그대로 두고, 운영자가 확인해 반영할 때까지 요청만 따로 둔다(docs/data.md §2 판본 이력, ADR-0086).
-- 2) artist·place에 판(version)을 더한다. 다른 이름·공연장 고치기의 If-Match가 이 값을 쓴다(openapi putOpsArtistAliases·updateOpsPlace).
-- 3) 멱등 기록 작업 목록에 판매자 정보 변경 요청을 더하고, 파트너(core_partner) 정책의 작업 목록도 함께 고친다(ADR-0337 결정 1).
-- 4) 관제(core_ops)에 search_alias 쓰기와 artist·place·production의 판 칸 권한을 준다.
CREATE TABLE IF NOT EXISTS "seller_profile_change" (
  "id" uuid PRIMARY KEY,
  "promoter_id" uuid NOT NULL,
  "changes" jsonb NOT NULL,
  "status" text NOT NULL DEFAULT 'IN_REVIEW',
  "requested_at" timestamp with time zone NOT NULL DEFAULT now(),
  "decided_at" timestamp with time zone,
  CONSTRAINT "seller_profile_change_promoter_fk" FOREIGN KEY ("promoter_id") REFERENCES "promoter"("id"),
  CONSTRAINT "seller_profile_change_status_check" CHECK ("status" in ('IN_REVIEW', 'APPLIED', 'REJECTED'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "seller_profile_change_promoter_idx" ON "seller_profile_change" ("promoter_id", "requested_at" DESC);
--> statement-breakpoint
-- 검토 중 요청은 파트너마다 하나다(openapi createPartnerSellerProfileChangeRequest 409). 동시에 온 두 요청도 DB가 막는다.
CREATE UNIQUE INDEX IF NOT EXISTS "seller_profile_change_open_uq" ON "seller_profile_change" ("promoter_id") WHERE "status" = 'IN_REVIEW';
--> statement-breakpoint
ALTER TABLE "artist" ADD COLUMN IF NOT EXISTS "version" integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE "artist" DROP CONSTRAINT IF EXISTS "artist_version_check";
--> statement-breakpoint
ALTER TABLE "artist" ADD CONSTRAINT "artist_version_check" CHECK ("artist"."version" >= 1) NOT VALID;
--> statement-breakpoint
ALTER TABLE "artist" VALIDATE CONSTRAINT "artist_version_check";
--> statement-breakpoint
ALTER TABLE "place" ADD COLUMN IF NOT EXISTS "version" integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE "place" DROP CONSTRAINT IF EXISTS "place_version_check";
--> statement-breakpoint
ALTER TABLE "place" ADD CONSTRAINT "place_version_check" CHECK ("place"."version" >= 1) NOT VALID;
--> statement-breakpoint
ALTER TABLE "place" VALIDATE CONSTRAINT "place_version_check";
--> statement-breakpoint
-- 파트너(core_partner): 자기 판매자 정보 변경 요청만 읽고 낸다. 값은 promoter에 있으므로 이 표는 요청 이력만 둔다.
GRANT SELECT, INSERT ON "seller_profile_change" TO core_partner;
--> statement-breakpoint
-- 관제(core_ops): 나중에 운영자 검토가 상태를 바꾸고 반영한다. 지금은 읽기·쓰기만 열고 지우기는 주지 않는다.
GRANT SELECT, INSERT, UPDATE ON "seller_profile_change" TO core_ops;
--> statement-breakpoint
-- 팬 경로(core_app)는 판매자 정보 변경 요청을 읽지 않는다. 기본 권한으로 생길 수 있는 SELECT를 회수한다.
REVOKE ALL ON "seller_profile_change" FROM core_app;
--> statement-breakpoint
ALTER TABLE "seller_profile_change" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS "seller_profile_change_partner_read" ON "seller_profile_change";
--> statement-breakpoint
CREATE POLICY "seller_profile_change_partner_read" ON "seller_profile_change" FOR SELECT TO core_partner
  USING ("promoter_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
DROP POLICY IF EXISTS "seller_profile_change_partner_insert" ON "seller_profile_change";
--> statement-breakpoint
CREATE POLICY "seller_profile_change_partner_insert" ON "seller_profile_change" FOR INSERT TO core_partner
  WITH CHECK ("promoter_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
DROP POLICY IF EXISTS "seller_profile_change_ops" ON "seller_profile_change";
--> statement-breakpoint
CREATE POLICY "seller_profile_change_ops" ON "seller_profile_change" FOR ALL TO core_ops USING (true) WITH CHECK (true);
--> statement-breakpoint
-- 관제 다른 이름·공연장 고치기: search_alias를 갈아 끼우고 artist·place·production의 판을 올린다.
GRANT INSERT, UPDATE ON "search_alias" TO core_ops;
--> statement-breakpoint
GRANT UPDATE ("name", "version") ON "artist" TO core_ops;
--> statement-breakpoint
-- 0050은 place의 칸 단위 SELECT를 주므로 새 version 칸은 따로 연다(artist는 0050이 표 단위 SELECT다)
GRANT SELECT ("version") ON "place" TO core_ops;
--> statement-breakpoint
GRANT UPDATE ("name", "address", "region", "status", "version") ON "place" TO core_ops;
--> statement-breakpoint
GRANT UPDATE ("version") ON "production" TO core_ops;
--> statement-breakpoint
-- 멱등 기록 작업 목록에 판매자 정보 변경 요청을 더한다(guidelines §4). 기존 행은 모두 새 목록을 만족한다.
ALTER TABLE "idempotency_record" DROP CONSTRAINT IF EXISTS "idempotency_record_operation_check";
--> statement-breakpoint
ALTER TABLE "idempotency_record" ADD CONSTRAINT "idempotency_record_operation_check" CHECK ("idempotency_record"."operation" in ('CREATE_PRODUCTION', 'CREATE_PRODUCTION_EVENT', 'CREATE_MERCH_ORDER', 'START_MERCH_PAYMENT', 'ACCEPT_MERCH_PAYMENT', 'CREATE_TICKET_ADDON', 'CANCEL_MERCH_ORDER', 'RETURN_MERCH_ORDER', 'SHOP_CANCEL_REFUND_ACCOUNT', 'CREATE_OPS_PROMOTER', 'CREATE_OPS_PROMOTER_CONTRACT_CHANGE', 'CREATE_APPEAL', 'CREATE_INQUIRY', 'CREATE_INQUIRY_MESSAGE', 'CREATE_PARTNER_SELLER_PROFILE_CHANGE')) NOT VALID;
--> statement-breakpoint
ALTER TABLE "idempotency_record" VALIDATE CONSTRAINT "idempotency_record_operation_check";
--> statement-breakpoint
DROP POLICY IF EXISTS "idempotency_record_partner_read" ON "idempotency_record";
--> statement-breakpoint
CREATE POLICY "idempotency_record_partner_read" ON "idempotency_record" FOR SELECT TO core_partner
  USING ("operation" IN ('CREATE_PRODUCTION', 'CREATE_PRODUCTION_EVENT', 'CREATE_PARTNER_SELLER_PROFILE_CHANGE') AND "tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
DROP POLICY IF EXISTS "idempotency_record_partner_insert" ON "idempotency_record";
--> statement-breakpoint
CREATE POLICY "idempotency_record_partner_insert" ON "idempotency_record" FOR INSERT TO core_partner
  WITH CHECK ("operation" IN ('CREATE_PRODUCTION', 'CREATE_PRODUCTION_EVENT', 'CREATE_PARTNER_SELLER_PROFILE_CHANGE') AND "tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
DROP POLICY IF EXISTS "idempotency_record_partner_update" ON "idempotency_record";
--> statement-breakpoint
CREATE POLICY "idempotency_record_partner_update" ON "idempotency_record" FOR UPDATE TO core_partner
  USING ("operation" IN ('CREATE_PRODUCTION', 'CREATE_PRODUCTION_EVENT', 'CREATE_PARTNER_SELLER_PROFILE_CHANGE') AND "tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK ("operation" IN ('CREATE_PRODUCTION', 'CREATE_PRODUCTION_EVENT', 'CREATE_PARTNER_SELLER_PROFILE_CHANGE') AND "tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
