-- 로그인할 수 없게 된 사람에게 한 번 보낼 주소(notify §4.21, ADR-0681, docs/data.md notification_direct_address).
-- 주소는 암호문(AES-256-GCM)만 둔다. 보낸 뒤 바로 지우고, 하루가 지난 행은 정비가 지운다.
-- 발송기(core_notify)만 읽고 쓰고, 정비(core_maintenance)는 기한을 보고 지우기만 한다.
CREATE TABLE "notification_direct_address" (
	"dedup_key" text PRIMARY KEY NOT NULL,
	"sealed_address" "bytea" NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "notification_direct_address_dedup_key_check" CHECK (char_length("notification_direct_address"."dedup_key") between 1 and 200)
);
--> statement-breakpoint
CREATE INDEX "notification_direct_address_expires_idx" ON "notification_direct_address" USING btree ("expires_at");
--> statement-breakpoint
ALTER TABLE "notification_direct_address" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE SELECT, INSERT, UPDATE, DELETE, TRUNCATE ON "notification_direct_address" FROM core_app, core_partner, core_ops;
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "notification_direct_address" TO core_notify;
--> statement-breakpoint
REVOKE SELECT, INSERT, UPDATE, TRUNCATE ON "notification_direct_address" FROM core_maintenance;
--> statement-breakpoint
GRANT SELECT ("expires_at"), DELETE ON "notification_direct_address" TO core_maintenance;
--> statement-breakpoint
CREATE POLICY "notification_direct_address_notify" ON "notification_direct_address" FOR ALL TO core_notify
  USING (true)
  WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY "notification_direct_address_maintenance_read" ON "notification_direct_address" FOR SELECT TO core_maintenance
  USING (true);
--> statement-breakpoint
CREATE POLICY "notification_direct_address_maintenance_delete" ON "notification_direct_address" FOR DELETE TO core_maintenance
  USING (true);
