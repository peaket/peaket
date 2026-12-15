-- peaket:no-transaction
-- F-06-3-notice: 파트너 알림 원장 partner_notification(notify §4.16, ADR-0468, docs/data.md partner_notification).
-- 중복 열쇠가 기본 키라 같은 알림은 한 행이고 값은 처음 것만 남는다. 받는 주소·상호·금액·본문은 두지 않는다.
-- 발송기(core_notify)는 읽기·넣기와 결과 칸 고치기만, 정비(core_maintenance)는 읽기·지우기만 한다.
-- 팬·파트너·운영 역할(core_app·core_partner·core_ops)은 이 표에 닿지 못한다(0004의 기본 SELECT도 거둔다).
CREATE TABLE "partner_notification" (
	"dedup_key" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"promoter_id" uuid NOT NULL,
	"vars" jsonb DEFAULT '{"payoutDate":""}'::jsonb NOT NULL,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone NOT NULL,
	"lease_until" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"last_error" text,
	"provider_message_id" text,
	"created_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "partner_notification_status_check" CHECK ("status" in ('PENDING', 'RETRYING', 'SENT', 'DEAD', 'EXPIRED')),
	CONSTRAINT "partner_notification_kind_check" CHECK ("kind" in ('PAYOUT_POSTPONED')),
	CONSTRAINT "partner_notification_attempts_check" CHECK ("attempts" >= 0),
	CONSTRAINT "partner_notification_dedup_key_check" CHECK (char_length("dedup_key") between 1 and 200),
	CONSTRAINT "partner_notification_error_check" CHECK ("last_error" is null or char_length("last_error") <= 64),
	CONSTRAINT "partner_notification_finished_check" CHECK (("status" in ('PENDING', 'RETRYING') and "finished_at" is null) or ("status" in ('SENT', 'DEAD', 'EXPIRED') and "finished_at" is not null)),
	CONSTRAINT "partner_notification_promoter_id_fk" FOREIGN KEY ("promoter_id") REFERENCES "promoter"("id") ON DELETE no action ON UPDATE no action
);
--> statement-breakpoint
-- 동시 생성(CONCURRENTLY)은 트랜잭션 밖에서만 돈다(docs/devops.md §7.2). 끊겨 INVALID 인덱스가 남은 채 다시 돌면 IF NOT EXISTS가 그것을 건너뛰므로 먼저 지운다
DROP INDEX CONCURRENTLY IF EXISTS "partner_notification_due_idx";
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "partner_notification_due_idx" ON "partner_notification" USING btree ("next_attempt_at") WHERE "partner_notification"."status" in ('PENDING', 'RETRYING');
--> statement-breakpoint
ALTER TABLE "partner_notification" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE SELECT, INSERT, UPDATE, DELETE, TRUNCATE ON "partner_notification" FROM core_app;
--> statement-breakpoint
REVOKE SELECT, INSERT, UPDATE, DELETE, TRUNCATE ON "partner_notification" FROM core_partner, core_ops;
--> statement-breakpoint
GRANT SELECT, INSERT ON "partner_notification" TO core_notify;
--> statement-breakpoint
GRANT UPDATE ("status", "attempts", "next_attempt_at", "lease_until", "last_error", "provider_message_id", "finished_at") ON "partner_notification" TO core_notify;
--> statement-breakpoint
GRANT SELECT, DELETE ON "partner_notification" TO core_maintenance;
--> statement-breakpoint
DROP POLICY IF EXISTS "partner_notification_notify_read" ON "partner_notification";
--> statement-breakpoint
CREATE POLICY "partner_notification_notify_read" ON "partner_notification" FOR SELECT TO core_notify
  USING (true);
--> statement-breakpoint
DROP POLICY IF EXISTS "partner_notification_notify_insert" ON "partner_notification";
--> statement-breakpoint
CREATE POLICY "partner_notification_notify_insert" ON "partner_notification" FOR INSERT TO core_notify
  WITH CHECK (true);
--> statement-breakpoint
DROP POLICY IF EXISTS "partner_notification_notify_update" ON "partner_notification";
--> statement-breakpoint
CREATE POLICY "partner_notification_notify_update" ON "partner_notification" FOR UPDATE TO core_notify
  USING ("status" in ('PENDING', 'RETRYING'))
  WITH CHECK ("status" in ('PENDING', 'RETRYING', 'SENT', 'DEAD', 'EXPIRED'));
--> statement-breakpoint
DROP POLICY IF EXISTS "partner_notification_maintenance_read" ON "partner_notification";
--> statement-breakpoint
CREATE POLICY "partner_notification_maintenance_read" ON "partner_notification" FOR SELECT TO core_maintenance
  USING (true);
--> statement-breakpoint
DROP POLICY IF EXISTS "partner_notification_maintenance_delete" ON "partner_notification";
--> statement-breakpoint
CREATE POLICY "partner_notification_maintenance_delete" ON "partner_notification" FOR DELETE TO core_maintenance
  USING (true);
--> statement-breakpoint
-- 발송기 역할은 판매자 표의 id·email 두 칸만 읽는다. 상호·연락처·주소·사업자등록번호·계약 값은 권한 밖이다.
GRANT SELECT ("id", "email") ON "promoter" TO core_notify;
--> statement-breakpoint
DROP POLICY IF EXISTS "promoter_notify_read" ON "promoter";
--> statement-breakpoint
CREATE POLICY "promoter_notify_read" ON "promoter" FOR SELECT TO core_notify
  USING (true);
