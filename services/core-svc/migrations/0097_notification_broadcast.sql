-- FEAT-open-cancel-alerts: 오픈 알림·취소표 알림의 대량 발송과 조각(notify §4.2, docs/data.md §2 ⑥, ADR-0557).
-- 회차·단계·판·창·신청 ID 범위·합계만 두고 계정 ID·받는 주소·본문은 두지 않는다.
CREATE TABLE "notification_broadcast" (
	"id" uuid PRIMARY KEY NOT NULL,
	"event_id" uuid NOT NULL,
	"phase" text NOT NULL,
	"version" text NOT NULL,
	"window_start" timestamptz NOT NULL,
	"window_end" timestamptz NOT NULL,
	"expires_at" timestamptz NOT NULL,
	"status" text NOT NULL DEFAULT 'SCHEDULED',
	"subscribed_until" timestamptz,
	"late_until" timestamptz,
	"sale_version" integer,
	"target_count" bigint NOT NULL DEFAULT 0,
	"sent_count" bigint NOT NULL DEFAULT 0,
	"skipped_count" bigint NOT NULL DEFAULT 0,
	"failed_count" bigint NOT NULL DEFAULT 0,
	"expired_count" bigint NOT NULL DEFAULT 0,
	"created_at" timestamptz NOT NULL,
	"finished_at" timestamptz,
	CONSTRAINT "notification_broadcast_event_phase_version_uq" UNIQUE ("event_id", "phase", "version"),
	CONSTRAINT "notification_broadcast_phase_check" CHECK ("phase" in ('OPEN_EMAIL', 'OPEN_VERIFY_PUSH', 'OPEN_LOBBY_PUSH', 'OPEN_CANCELLED_EMAIL', 'CANCEL_PUSH', 'CANCEL_EMAIL')),
	CONSTRAINT "notification_broadcast_status_check" CHECK ("status" in ('SCHEDULED', 'RUNNING', 'DONE', 'CANCELLED')),
	CONSTRAINT "notification_broadcast_version_check" CHECK (char_length("version") between 1 and 40),
	CONSTRAINT "notification_broadcast_window_check" CHECK ("window_start" <= "window_end" and "window_end" <= "expires_at")
);
--> statement-breakpoint
CREATE INDEX "notification_broadcast_open_idx" ON "notification_broadcast" ("window_start") WHERE "status" in ('SCHEDULED', 'RUNNING');
--> statement-breakpoint
CREATE INDEX "notification_broadcast_expires_idx" ON "notification_broadcast" ("expires_at");
--> statement-breakpoint
CREATE TABLE "notification_broadcast_chunk" (
	"broadcast_id" uuid NOT NULL REFERENCES "notification_broadcast"("id") ON DELETE cascade,
	"chunk_no" integer NOT NULL,
	"id_from" uuid NOT NULL,
	"id_to" uuid,
	"slot_at" timestamptz NOT NULL,
	"status" text NOT NULL DEFAULT 'PENDING',
	"lease_until" timestamptz,
	"attempt_count" integer NOT NULL DEFAULT 0,
	"sent_upto" uuid,
	"sent_count" integer NOT NULL DEFAULT 0,
	"skipped_count" integer NOT NULL DEFAULT 0,
	"failed_count" integer NOT NULL DEFAULT 0,
	"gone_count" integer NOT NULL DEFAULT 0,
	CONSTRAINT "notification_broadcast_chunk_pk" PRIMARY KEY ("broadcast_id", "chunk_no"),
	CONSTRAINT "notification_broadcast_chunk_status_check" CHECK ("status" in ('PENDING', 'RUNNING', 'DONE', 'EXPIRED', 'CANCELLED')),
	CONSTRAINT "notification_broadcast_chunk_no_check" CHECK ("chunk_no" >= 0)
);
--> statement-breakpoint
CREATE INDEX "notification_broadcast_chunk_slot_idx" ON "notification_broadcast_chunk" ("slot_at") WHERE "status" in ('PENDING', 'RUNNING');
--> statement-breakpoint
-- 발송기: 계획하고, 조각을 집고, 진행을 적는다. 지우기는 정비 역할만 한다.
GRANT SELECT, INSERT, UPDATE ON "notification_broadcast", "notification_broadcast_chunk" TO core_notify;
--> statement-breakpoint
GRANT SELECT, DELETE ON "notification_broadcast" TO core_maintenance;
--> statement-breakpoint
-- 팬·앱 경로(core_app)는 두 표를 읽지 않는다. 0004의 기본 SELECT를 회수한다(0078과 같은 꼴).
REVOKE SELECT, INSERT, UPDATE, DELETE ON "notification_broadcast", "notification_broadcast_chunk" FROM core_app;
