-- F-06-9 제공자 결과·CS 다시 보내기(ADR-0388·0389, docs/data.md notification_provider_event·notification_delivery·notification_job).
-- 파티션 표(notification_delivery)라 drizzle-kit 생성기를 쓰지 않고 손으로 쓴다(ADR-0083·0114).
ALTER TABLE "notification_job" ADD COLUMN "resend_of" uuid;
--> statement-breakpoint
ALTER TABLE "notification_job" ADD COLUMN "resend_no" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "notification_job" ADD CONSTRAINT "notification_job_resend_no_check" CHECK ("notification_job"."resend_no" >= 0) NOT VALID;
--> statement-breakpoint
CREATE INDEX "notification_job_resend_of_idx" ON "notification_job" USING btree ("resend_of") WHERE "notification_job"."resend_of" is not null;
--> statement-breakpoint
ALTER TABLE "notification_delivery" ADD COLUMN "delivery_id" uuid;
--> statement-breakpoint
ALTER TABLE "notification_delivery" ADD COLUMN "requested_channel" text;
--> statement-breakpoint
ALTER TABLE "notification_delivery" ADD COLUMN "resend_of" uuid;
--> statement-breakpoint
ALTER TABLE "notification_delivery" ADD COLUMN "resend_no" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "notification_delivery" ADD COLUMN "provider_status" text;
--> statement-breakpoint
ALTER TABLE "notification_delivery" ADD COLUMN "provider_result_code" text;
--> statement-breakpoint
ALTER TABLE "notification_delivery" ADD COLUMN "provider_event_id" text;
--> statement-breakpoint
ALTER TABLE "notification_delivery" ADD COLUMN "provider_updated_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "notification_delivery" ADD CONSTRAINT "notification_delivery_provider_status_check" CHECK ("notification_delivery"."provider_status" is null or "notification_delivery"."provider_status" in ('ACCEPTED', 'DELIVERED', 'BOUNCED', 'COMPLAINED', 'REJECTED', 'DELAYED', 'FAILED', 'UNKNOWN')) NOT VALID;
--> statement-breakpoint
ALTER TABLE "notification_delivery" ADD CONSTRAINT "notification_delivery_resend_no_check" CHECK ("notification_delivery"."resend_no" >= 0) NOT VALID;
--> statement-breakpoint
-- 파티션 표의 유일 제약은 파티션 키를 포함해야 한다. delivery_id는 UUIDv7이라 (delivery_id, sent_at)로 사실상 하나다
CREATE UNIQUE INDEX "notification_delivery_delivery_id_uq" ON "notification_delivery" USING btree ("delivery_id", "sent_at");
--> statement-breakpoint
CREATE INDEX "notification_delivery_provider_message_idx" ON "notification_delivery" USING btree ("provider_message_id") WHERE "notification_delivery"."provider_message_id" is not null;
--> statement-breakpoint
CREATE INDEX "notification_delivery_resend_idx" ON "notification_delivery" USING btree ("resend_of", "created_at") WHERE "notification_delivery"."resend_of" is not null;
--> statement-breakpoint
CREATE TABLE "notification_provider_event" (
	"provider" text NOT NULL,
	"provider_event_id" text NOT NULL,
	"provider_message_id" text,
	"event_type" text NOT NULL,
	"result_code" text,
	"occurred_at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	"applied_at" timestamp with time zone,
	CONSTRAINT "notification_provider_event_provider_check" CHECK ("notification_provider_event"."provider" in ('ses', 'solapi')),
	CONSTRAINT "notification_provider_event_provider_provider_event_id_pk" PRIMARY KEY("provider","provider_event_id")
);
--> statement-breakpoint
CREATE INDEX "notification_provider_event_message_idx" ON "notification_provider_event" USING btree ("provider_message_id") WHERE "notification_provider_event"."provider_message_id" is not null;
--> statement-breakpoint
CREATE INDEX "notification_provider_event_received_idx" ON "notification_provider_event" USING btree ("received_at");
--> statement-breakpoint
-- 발송기(core_notify): 제공자 사건을 넣고 반영 시각만 고친다. 원장의 provider_* 칸만 고친다(다른 칸·끝난 행은 되돌리지 않는다)
GRANT SELECT, INSERT ON "notification_provider_event" TO core_notify;
--> statement-breakpoint
GRANT UPDATE ("applied_at") ON "notification_provider_event" TO core_notify;
--> statement-breakpoint
GRANT UPDATE ("provider_status", "provider_result_code", "provider_event_id", "provider_updated_at") ON "notification_delivery" TO core_notify;
