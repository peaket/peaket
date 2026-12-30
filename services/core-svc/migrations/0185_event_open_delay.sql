-- 오픈 미루기(ADR-0706, docs/data.md event_open_delay): 관제가 판매 승인된 회차의 오픈 시각을 뒤로 옮긴 기록.
-- 감사 로그는 ops-svc에 있다. 회차와 같은 트랜잭션에서 여기 남기고, 보낸 뒤 보낸 시각을 적는다(0127 event_scale_change와 같은 방식).
ALTER TABLE "event" ADD COLUMN "open_delayed_from" timestamp with time zone;
--> statement-breakpoint
CREATE TABLE "event_open_delay" (
	"id" uuid PRIMARY KEY NOT NULL,
	"event_id" uuid NOT NULL,
	"promoter_id" uuid NOT NULL,
	"from_open_at" timestamp with time zone NOT NULL,
	"to_open_at" timestamp with time zone NOT NULL,
	"reason" text NOT NULL,
	"partner_confirmation" text NOT NULL,
	"changed_by" uuid NOT NULL,
	"changed_at" timestamp with time zone NOT NULL,
	"audit_sent_at" timestamp with time zone,
	"audit_refused_count" integer DEFAULT 0 NOT NULL,
	"audit_failed_at" timestamp with time zone,
	CONSTRAINT "event_open_delay_event_fk" FOREIGN KEY ("event_id") REFERENCES "event"("id"),
	CONSTRAINT "event_open_delay_later_check" CHECK ("to_open_at" > "from_open_at"),
	CONSTRAINT "event_open_delay_reason_check" CHECK (char_length("reason") between 1 and 500),
	CONSTRAINT "event_open_delay_confirmation_check" CHECK (char_length("partner_confirmation") between 1 and 200),
	CONSTRAINT "event_open_delay_refused_check" CHECK ("audit_refused_count" >= 0)
);
--> statement-breakpoint
CREATE INDEX "event_open_delay_event_idx" ON "event_open_delay" USING btree ("event_id", "changed_at");
--> statement-breakpoint
CREATE INDEX "event_open_delay_unsent_idx" ON "event_open_delay" USING btree ("changed_at") WHERE "audit_sent_at" is null and "audit_failed_at" is null;
--> statement-breakpoint
ALTER TABLE "event_open_delay" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "event_open_delay_ops" ON "event_open_delay" FOR ALL TO core_ops USING (true) WITH CHECK (true);
--> statement-breakpoint
-- 알림 계획(core_app)은 방금 미룬 회차인지만 본다. 사유와 사람은 읽지 못한다
CREATE POLICY "event_open_delay_app" ON "event_open_delay" FOR SELECT TO core_app USING (true);
--> statement-breakpoint
REVOKE ALL ON "event_open_delay" FROM core_app;
--> statement-breakpoint
GRANT SELECT ("event_id", "to_open_at", "changed_at") ON "event_open_delay" TO core_app;
--> statement-breakpoint
-- 적은 사유와 사람은 고치지 못하고 보내기 칸만 고친다
GRANT SELECT, INSERT, UPDATE ("audit_sent_at", "audit_refused_count", "audit_failed_at") ON "event_open_delay" TO core_ops;
--> statement-breakpoint
GRANT UPDATE ("open_delayed_from") ON "event" TO core_ops;
--> statement-breakpoint
-- 미룬 시각이 다른 공연의 오픈과 겹치는지를 공연 등록과 같은 함수로 본다(0004)
GRANT EXECUTE ON FUNCTION public_open_times(timestamptz, timestamptz, uuid) TO core_ops;
--> statement-breakpoint
-- 알림 종류와 발송 단계를 넓힌다. 옛 줄은 모두 맞으므로 NOT VALID로 걸고 0186이 따로 검증한다(docs/devops.md §7.2)
ALTER TABLE "partner_inbox" DROP CONSTRAINT IF EXISTS "partner_inbox_kind_check",
  ADD CONSTRAINT "partner_inbox_kind_check" CHECK ("kind" in ('SALE_REVIEW_APPROVED', 'SALE_REVIEW_REJECTED', 'SELLER_CHANGE_DECIDED', 'WEBHOOK_DELIVERY_FAILED', 'WEBHOOK_DISABLED', 'PAYOUT_POSTPONED', 'SETTLEMENT_NOTIFIED', 'PAYOUT_COMPLETED', 'EVENT_CANCELLATION_DECIDED', 'URGENT_NOTICE', 'PRODUCTION_IMAGE_TAKEN_DOWN', 'PRODUCTION_IMAGE_RESTORED', 'PAYOUT_ACCOUNT_CHANGED', 'PAYOUT_FAILED', 'PAYOUT_HELD', 'MERCH_RETURN_REQUESTED', 'BOX_OFFICE_UNSETTLED', 'EVENT_OPEN_DELAYED')) NOT VALID;
--> statement-breakpoint
ALTER TABLE "notification_broadcast" DROP CONSTRAINT IF EXISTS "notification_broadcast_phase_check",
  ADD CONSTRAINT "notification_broadcast_phase_check" CHECK ("phase" in ('OPEN_EMAIL', 'OPEN_VERIFY_PUSH', 'OPEN_LOBBY_PUSH', 'OPEN_CANCELLED_EMAIL', 'OPEN_DELAYED_PUSH', 'OPEN_DELAYED_EMAIL', 'CANCEL_PUSH', 'CANCEL_EMAIL')) NOT VALID;
