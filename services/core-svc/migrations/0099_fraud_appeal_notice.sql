-- 부정 예매 소명 알림을 마지막으로 보낸 상태(notify §4.5, ADR-0171·0173·0558, docs/data.md fraud_appeal_notice).
-- 사본(SetFraudAppealView)의 새 판을 이 행과 견주어 알릴 것을 정한다. 이름·연락처·사유·조사관 글은 두지 않는다.
-- 발송기(core_notify)만 읽고 쓰고, 정비(core_maintenance)는 읽기·지우기만 한다. 팬·파트너·운영 역할은 닿지 못한다(0004의 기본 SELECT도 거둔다).
CREATE TABLE "fraud_appeal_notice" (
	"account_id" uuid NOT NULL,
	"case_id" uuid NOT NULL,
	"version" bigint NOT NULL,
	"party" text NOT NULL,
	"appeal_state" text NOT NULL,
	"objection_state" text NOT NULL,
	"notified_cancelled_count" integer DEFAULT 0 NOT NULL,
	"notified_excluded_count" integer DEFAULT 0 NOT NULL,
	"notified_restricted_until" timestamp with time zone,
	"notified_grant_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"notified_lock_active" boolean DEFAULT false NOT NULL,
	"request_version" bigint,
	"first_viewed_at" timestamp with time zone,
	"purge_after" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "fraud_appeal_notice_account_id_case_id_pk" PRIMARY KEY("account_id","case_id"),
	CONSTRAINT "fraud_appeal_notice_party_check" CHECK ("fraud_appeal_notice"."party" in ('PAYER', 'HOLDER')),
	CONSTRAINT "fraud_appeal_notice_appeal_state_check" CHECK ("fraud_appeal_notice"."appeal_state" in ('OPEN', 'SUBMITTED', 'ACCEPTED', 'REJECTED', 'EXPIRED')),
	CONSTRAINT "fraud_appeal_notice_objection_state_check" CHECK ("fraud_appeal_notice"."objection_state" in ('NONE', 'SUBMITTED', 'ACCEPTED', 'REJECTED')),
	CONSTRAINT "fraud_appeal_notice_count_check" CHECK ("fraud_appeal_notice"."notified_cancelled_count" >= 0 and "fraud_appeal_notice"."notified_excluded_count" >= 0)
);
--> statement-breakpoint
ALTER TABLE "fraud_appeal_notice" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE SELECT, INSERT, UPDATE, DELETE, TRUNCATE ON "fraud_appeal_notice" FROM core_app;
--> statement-breakpoint
REVOKE SELECT, INSERT, UPDATE, DELETE, TRUNCATE ON "fraud_appeal_notice" FROM core_partner, core_ops;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "fraud_appeal_notice" TO core_notify;
--> statement-breakpoint
GRANT SELECT, DELETE ON "fraud_appeal_notice" TO core_maintenance;
--> statement-breakpoint
CREATE POLICY "fraud_appeal_notice_notify_read" ON "fraud_appeal_notice" FOR SELECT TO core_notify
  USING (true);
--> statement-breakpoint
CREATE POLICY "fraud_appeal_notice_notify_insert" ON "fraud_appeal_notice" FOR INSERT TO core_notify
  WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY "fraud_appeal_notice_notify_update" ON "fraud_appeal_notice" FOR UPDATE TO core_notify
  USING (true)
  WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY "fraud_appeal_notice_maintenance_read" ON "fraud_appeal_notice" FOR SELECT TO core_maintenance
  USING (true);
--> statement-breakpoint
CREATE POLICY "fraud_appeal_notice_maintenance_delete" ON "fraud_appeal_notice" FOR DELETE TO core_maintenance
  USING (true);
