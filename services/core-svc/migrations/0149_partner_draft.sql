-- 파트너가 [임시저장]한 공연 등록·좌석맵 초안(ADR-0607 결정 3, docs/data.md partner_draft).
-- 표 하나를 더하기만 한다. 앞 판의 코드는 이 표를 모르므로 함께 돌아도 된다. 빈 표라 색인도 여기서 만든다.
-- 키에 판매자와 계정이 들어 있어, 같은 초안 ID를 다른 계정이 써도 서로 있는지조차 알 수 없다.
CREATE TABLE "partner_draft" (
	"promoter_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"id" uuid NOT NULL,
	"title" text NOT NULL,
	"step" integer NOT NULL,
	"production_id" uuid,
	"has_seatmap" boolean NOT NULL,
	"content" json NOT NULL,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "partner_draft_pk" PRIMARY KEY("promoter_id", "account_id", "id"),
	CONSTRAINT "partner_draft_step_check" CHECK ("step" between 1 and 5),
	CONSTRAINT "partner_draft_version_check" CHECK ("version" >= 1),
	CONSTRAINT "partner_draft_title_check" CHECK (char_length("title") <= 200),
	CONSTRAINT "partner_draft_promoter_id_promoter_id_fk" FOREIGN KEY ("promoter_id") REFERENCES "promoter"("id") ON DELETE no action ON UPDATE no action
);
--> statement-breakpoint
CREATE INDEX "partner_draft_updated_idx" ON "partner_draft" USING btree ("updated_at");
--> statement-breakpoint
ALTER TABLE "partner_draft" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
-- 0004의 기본 권한으로 새 표는 core_app이 읽을 수 있게 태어난다. 파트너 경로 말고는 이 표에 닿지 않으므로 거둔다
REVOKE SELECT, INSERT, UPDATE, DELETE, TRUNCATE ON "partner_draft" FROM core_app, core_partner, core_ops, core_notify;
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "partner_draft" TO core_partner;
--> statement-breakpoint
GRANT UPDATE ("title", "step", "production_id", "has_seatmap", "content", "version", "updated_at") ON "partner_draft" TO core_partner;
--> statement-breakpoint
-- 정비 역할은 고르고 지우기만 한다. 내용과 이름은 읽지 못한다
GRANT SELECT ("promoter_id", "account_id", "id", "updated_at"), DELETE ON "partner_draft" TO core_maintenance;
--> statement-breakpoint
CREATE POLICY "partner_draft_partner" ON "partner_draft" FOR ALL TO core_partner
  USING ("promoter_id" = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK ("promoter_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "partner_draft_maintenance_read" ON "partner_draft" FOR SELECT TO core_maintenance
  USING (true);
--> statement-breakpoint
CREATE POLICY "partner_draft_maintenance_delete" ON "partner_draft" FOR DELETE TO core_maintenance
  USING (true);
--> statement-breakpoint
-- 초안에 담은 이미지(결정 6). 파일은 비공개 자리 hidden/draft/{id}/에 있다. 행을 먼저 넣고 파일을 둔 뒤 stored_at을 적으므로, 중간에 끊겨도 정비 일이 파일을 찾아 지운다.
-- 초안이 지워져도 파일을 지울 때까지 행이 남아야 해서 초안으로 가는 외래 키를 두지 않는다
CREATE TABLE "partner_draft_image" (
	"id" uuid PRIMARY KEY NOT NULL,
	"promoter_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"draft_id" uuid NOT NULL,
	"image_key" text NOT NULL,
	"kind" text NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"stored_at" timestamp with time zone,
	"discarded_at" timestamp with time zone,
	CONSTRAINT "partner_draft_image_kind_check" CHECK ("kind" in ('POSTER', 'DETAIL', 'TRACE')),
	CONSTRAINT "partner_draft_image_key_check" CHECK ("image_key" ~ '^[A-Za-z0-9_-]{1,64}$')
);
--> statement-breakpoint
CREATE UNIQUE INDEX "partner_draft_image_live_uq" ON "partner_draft_image" USING btree ("promoter_id","account_id","draft_id","image_key") WHERE "stored_at" is not null and "discarded_at" is null;
--> statement-breakpoint
CREATE INDEX "partner_draft_image_draft_idx" ON "partner_draft_image" USING btree ("promoter_id","account_id","draft_id");
--> statement-breakpoint
ALTER TABLE "partner_draft_image" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE SELECT, INSERT, UPDATE, DELETE, TRUNCATE ON "partner_draft_image" FROM core_app, core_partner, core_ops, core_notify;
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "partner_draft_image" TO core_partner;
--> statement-breakpoint
GRANT UPDATE ("stored_at", "discarded_at") ON "partner_draft_image" TO core_partner;
--> statement-breakpoint
GRANT SELECT ("id", "promoter_id", "account_id", "draft_id", "created_at", "stored_at", "discarded_at"), DELETE ON "partner_draft_image" TO core_maintenance;
--> statement-breakpoint
CREATE POLICY "partner_draft_image_partner" ON "partner_draft_image" FOR ALL TO core_partner
  USING ("promoter_id" = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK ("promoter_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "partner_draft_image_maintenance_read" ON "partner_draft_image" FOR SELECT TO core_maintenance
  USING (true);
--> statement-breakpoint
CREATE POLICY "partner_draft_image_maintenance_delete" ON "partner_draft_image" FOR DELETE TO core_maintenance
  USING (true);
