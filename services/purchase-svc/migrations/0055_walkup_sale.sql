-- 매표소 판매(ADR-0648, docs/features/box-office.md §5.1, docs/data.md walkup_window·walkup_sale·walkup_sale_item·walkup_sale_event).
-- seat_sale은 온라인과 매표소가 함께 쓴다: 계정이 없는 매표소 행을 받게 account_id를 풀고, 경로(channel)가 WALKUP일 때만 비게 한다.
-- channel은 상수 기본값이라 표를 다시 쓰지 않는다. CHECK는 NOT VALID로 걸고 따로 확인해 쓰기를 오래 막지 않는다.
-- 생성기가 함께 낸 ticket_issue_job 문장은 스냅샷만 어긋난 것이라 뺐다(DB는 이미 그 모양이다).
CREATE TABLE "walkup_sale" (
	"id" uuid PRIMARY KEY NOT NULL,
	"event_id" uuid NOT NULL,
	"seller_account_id" uuid NOT NULL,
	"device_id" text NOT NULL,
	"status" text NOT NULL,
	"amount" integer NOT NULL,
	"idempotency_key" text NOT NULL,
	"hold_expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"collecting_at" timestamp with time zone,
	"stop_requested_at" timestamp with time zone,
	"sold_at" timestamp with time zone,
	"printed_at" timestamp with time zone,
	"issue_generation" integer DEFAULT 1 NOT NULL,
	"next_check_at" timestamp with time zone,
	"check_attempts" integer DEFAULT 0 NOT NULL,
	"canceled_at" timestamp with time zone,
	"cancellation_id" uuid,
	"cancel_reason" text,
	"refund_amount" integer,
	"refund_status" text,
	CONSTRAINT "walkup_sale_status_check" CHECK ("walkup_sale"."status" in ('HELD', 'COLLECTING', 'SOLD', 'RELEASED', 'CANCELED')),
	CONSTRAINT "walkup_sale_amount_check" CHECK ("walkup_sale"."amount" > 0),
	CONSTRAINT "walkup_sale_sold_check" CHECK ("walkup_sale"."status" not in ('SOLD', 'CANCELED') or "walkup_sale"."sold_at" is not null),
	CONSTRAINT "walkup_sale_cancel_check" CHECK (("walkup_sale"."status" = 'CANCELED') = ("walkup_sale"."cancellation_id" is not null and "walkup_sale"."cancel_reason" is not null and "walkup_sale"."refund_amount" is not null and "walkup_sale"."refund_status" is not null)),
	CONSTRAINT "walkup_sale_cancel_reason_check" CHECK ("walkup_sale"."cancel_reason" in ('MISTAKE', 'CUSTOMER', 'EVENT_CANCELLED')),
	CONSTRAINT "walkup_sale_refund_check" CHECK ("walkup_sale"."refund_status" in ('PENDING', 'DONE', 'FAILED') and "walkup_sale"."refund_amount" between 0 and "walkup_sale"."amount")
);
--> statement-breakpoint
CREATE TABLE "walkup_sale_event" (
	"id" uuid PRIMARY KEY NOT NULL,
	"event_id" uuid NOT NULL,
	"sale_id" uuid,
	"kind" text NOT NULL,
	"actor_account_id" uuid,
	"device_id" text,
	"amount" integer,
	"detail" text,
	"occurred_at" timestamp with time zone NOT NULL,
	CONSTRAINT "walkup_sale_event_kind_check" CHECK ("walkup_sale_event"."kind" in ('ENABLED', 'DISABLED', 'OPENED', 'CLOSED', 'HELD', 'COLLECTING', 'STOP_REQUESTED', 'SOLD', 'RELEASED', 'TICKETS_ISSUED', 'PRINTED', 'REISSUED', 'CANCELED', 'REFUND_DONE', 'REFUND_FAILED')),
	CONSTRAINT "walkup_sale_event_detail_check" CHECK (char_length("walkup_sale_event"."detail") <= 200)
);
--> statement-breakpoint
CREATE TABLE "walkup_sale_item" (
	"sale_id" uuid NOT NULL,
	"seat_id" uuid NOT NULL,
	"seat_index" integer NOT NULL,
	"section_id" text NOT NULL,
	"section_index" integer NOT NULL,
	"seat_offset" integer NOT NULL,
	"tier_id" text NOT NULL,
	"tier_name" text NOT NULL,
	"seat_label" text NOT NULL,
	"gate_zone" text NOT NULL,
	"unit_price" integer NOT NULL,
	"ticket_id" uuid,
	CONSTRAINT "walkup_sale_item_pkey" PRIMARY KEY("sale_id","seat_id"),
	CONSTRAINT "walkup_sale_item_price_check" CHECK ("walkup_sale_item"."unit_price" >= 0)
);
--> statement-breakpoint
CREATE TABLE "walkup_window" (
	"event_id" uuid PRIMARY KEY NOT NULL,
	"enabled" boolean NOT NULL,
	"status" text NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "walkup_window_status_check" CHECK ("walkup_window"."status" in ('READY', 'OPEN', 'CLOSED'))
);
--> statement-breakpoint
ALTER TABLE "seat_sale" ALTER COLUMN "account_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "seat_sale" ADD COLUMN "channel" text DEFAULT 'ONLINE' NOT NULL;--> statement-breakpoint
ALTER TABLE "walkup_sale_item" ADD CONSTRAINT "walkup_sale_item_sale_id_walkup_sale_id_fk" FOREIGN KEY ("sale_id") REFERENCES "public"."walkup_sale"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "walkup_sale_idempotency_key" ON "walkup_sale" USING btree ("event_id","seller_account_id","idempotency_key");--> statement-breakpoint
CREATE UNIQUE INDEX "walkup_sale_held_key" ON "walkup_sale" USING btree ("event_id","seller_account_id") WHERE "walkup_sale"."status" = 'HELD';--> statement-breakpoint
CREATE INDEX "walkup_sale_event_idx" ON "walkup_sale" USING btree ("event_id","created_at");--> statement-breakpoint
CREATE INDEX "walkup_sale_due_idx" ON "walkup_sale" USING btree ("next_check_at") WHERE "walkup_sale"."next_check_at" is not null;--> statement-breakpoint
CREATE INDEX "walkup_sale_event_event_idx" ON "walkup_sale_event" USING btree ("event_id","occurred_at");--> statement-breakpoint
CREATE INDEX "walkup_sale_item_ticket_idx" ON "walkup_sale_item" USING btree ("ticket_id") WHERE "walkup_sale_item"."ticket_id" is not null;--> statement-breakpoint
ALTER TABLE "seat_sale" ADD CONSTRAINT "seat_sale_channel_account_check" CHECK (("seat_sale"."channel" = 'ONLINE' and "seat_sale"."account_id" is not null) or ("seat_sale"."channel" = 'WALKUP' and "seat_sale"."account_id" is null)) NOT VALID;--> statement-breakpoint
ALTER TABLE "seat_sale" VALIDATE CONSTRAINT "seat_sale_channel_account_check";