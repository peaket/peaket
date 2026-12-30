-- 유보석과 초대권(ADR-0710·0712, docs/features/reserved-seats.md §9, docs/data.md seat_reservation·invitation·seat_reservation_event).
-- 유보석도 seat_sale에 한 줄을 둔다: 상태와 경로에 RESERVED를 더한다. 허용 값을 늘리기만 하므로 옛 행은 모두 맞고, 0072가 확인한다.
-- 좌석을 두 번 쓰지 못하게 막는 유일 색인은 0071이 넓힌다. 그 전에는 앱이 RESERVED를 쓰지 않는다.
CREATE TABLE "invitation" (
	"id" uuid PRIMARY KEY NOT NULL,
	"event_id" uuid NOT NULL,
	"reservation_id" uuid NOT NULL,
	"recipient_name" text,
	"recipient_phone_last4" text,
	"personal_data_until" timestamp with time zone NOT NULL,
	"status" text NOT NULL,
	"issue_generation" integer DEFAULT 1 NOT NULL,
	"ticket_id" uuid,
	"next_check_at" timestamp with time zone,
	"check_attempts" integer DEFAULT 0 NOT NULL,
	"issued_by" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"issued_at" timestamp with time zone,
	"printed_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	CONSTRAINT "invitation_status_check" CHECK ("invitation"."status" in ('ISSUING', 'ISSUED', 'RECLAIMED', 'EVENT_CANCELLED')),
	CONSTRAINT "invitation_ticket_check" CHECK ("invitation"."status" <> 'ISSUED' or ("invitation"."ticket_id" is not null and "invitation"."issued_at" is not null)),
	CONSTRAINT "invitation_ended_check" CHECK (("invitation"."status" in ('RECLAIMED', 'EVENT_CANCELLED')) = ("invitation"."ended_at" is not null)),
	CONSTRAINT "invitation_recipient_check" CHECK (char_length("invitation"."recipient_name") between 1 and 40 and ("invitation"."recipient_phone_last4" is null or ("invitation"."recipient_name" is not null and "invitation"."recipient_phone_last4" ~ '^[0-9]{4}$')))
);
--> statement-breakpoint
CREATE TABLE "seat_reservation" (
	"id" uuid PRIMARY KEY NOT NULL,
	"event_id" uuid NOT NULL,
	"seat_id" uuid NOT NULL,
	"seat_index" integer NOT NULL,
	"section_id" text NOT NULL,
	"section_index" integer NOT NULL,
	"seat_offset" integer NOT NULL,
	"tier_id" text NOT NULL,
	"tier_name" text NOT NULL,
	"seat_label" text NOT NULL,
	"gate_zone" text NOT NULL,
	"reason" text NOT NULL,
	"note" text,
	"release_at" timestamp with time zone,
	"status" text NOT NULL,
	"unsynced_since" timestamp with time zone,
	"sync_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"released_at" timestamp with time zone,
	"release_cause" text,
	CONSTRAINT "seat_reservation_status_check" CHECK ("seat_reservation"."status" in ('PLACING', 'HELD', 'RELEASED')),
	CONSTRAINT "seat_reservation_reason_check" CHECK ("seat_reservation"."reason" in ('PROMOTER', 'ON_SITE', 'GUEST', 'GROUP', 'OBSTRUCTED_VIEW', 'EQUIPMENT', 'OTHER_OUTLET', 'OTHER')),
	CONSTRAINT "seat_reservation_note_check" CHECK (char_length("seat_reservation"."note") between 1 and 200),
	CONSTRAINT "seat_reservation_release_check" CHECK (("seat_reservation"."status" = 'RELEASED') = ("seat_reservation"."released_at" is not null and "seat_reservation"."release_cause" is not null)),
	CONSTRAINT "seat_reservation_cause_check" CHECK ("seat_reservation"."release_cause" in ('PARTNER', 'SCHEDULED', 'BOX_OFFICE', 'NOT_PLACED'))
);
--> statement-breakpoint
CREATE TABLE "seat_reservation_event" (
	"id" uuid PRIMARY KEY NOT NULL,
	"event_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"reservation_ids" uuid[] NOT NULL,
	"invitation_id" uuid,
	"actor_account_id" uuid,
	"device_id" text,
	"detail" text,
	"occurred_at" timestamp with time zone NOT NULL,
	CONSTRAINT "seat_reservation_event_kind_check" CHECK ("seat_reservation_event"."kind" in ('RESERVED', 'RELEASED', 'RESCHEDULED', 'INVITED', 'TICKET_ISSUED', 'PRINTED', 'REISSUED', 'RECLAIMED', 'EVENT_CANCELLED', 'PERSONAL_DATA_CLEARED')),
	CONSTRAINT "seat_reservation_event_detail_check" CHECK (char_length("seat_reservation_event"."detail") <= 200)
);
--> statement-breakpoint
ALTER TABLE "invitation" ADD CONSTRAINT "invitation_reservation_id_seat_reservation_id_fk" FOREIGN KEY ("reservation_id") REFERENCES "public"."seat_reservation"("id");
--> statement-breakpoint
CREATE UNIQUE INDEX "invitation_active_key" ON "invitation" USING btree ("reservation_id") WHERE "invitation"."status" in ('ISSUING', 'ISSUED');
--> statement-breakpoint
CREATE INDEX "invitation_event_idx" ON "invitation" USING btree ("event_id","created_at");
--> statement-breakpoint
CREATE INDEX "invitation_due_idx" ON "invitation" USING btree ("next_check_at") WHERE "invitation"."next_check_at" is not null;
--> statement-breakpoint
CREATE INDEX "invitation_personal_data_idx" ON "invitation" USING btree ("personal_data_until") WHERE "invitation"."recipient_name" is not null;
--> statement-breakpoint
CREATE INDEX "invitation_issued_idx" ON "invitation" USING btree ("issued_at") WHERE "invitation"."issued_at" is not null;
--> statement-breakpoint
CREATE INDEX "invitation_ended_idx" ON "invitation" USING btree ("ended_at") WHERE "invitation"."ended_at" is not null;
--> statement-breakpoint
CREATE UNIQUE INDEX "seat_reservation_active_key" ON "seat_reservation" USING btree ("event_id","seat_id") WHERE "seat_reservation"."status" <> 'RELEASED';
--> statement-breakpoint
CREATE INDEX "seat_reservation_due_idx" ON "seat_reservation" USING btree ("release_at") WHERE "seat_reservation"."status" = 'HELD' and "seat_reservation"."release_at" is not null;
--> statement-breakpoint
CREATE INDEX "seat_reservation_unsynced_idx" ON "seat_reservation" USING btree ("sync_at") WHERE "seat_reservation"."unsynced_since" is not null;
--> statement-breakpoint
CREATE INDEX "seat_reservation_placing_idx" ON "seat_reservation" USING btree ("created_at") WHERE "seat_reservation"."status" = 'PLACING';
--> statement-breakpoint
CREATE INDEX "seat_reservation_event_event_idx" ON "seat_reservation_event" USING btree ("event_id","occurred_at");
--> statement-breakpoint
ALTER TABLE "seat_sale" DROP CONSTRAINT "seat_sale_status_check";
--> statement-breakpoint
ALTER TABLE "seat_sale" DROP CONSTRAINT "seat_sale_channel_account_check";
--> statement-breakpoint
ALTER TABLE "seat_sale" ADD CONSTRAINT "seat_sale_reserved_check" CHECK (("seat_sale"."channel" = 'RESERVED') = ("seat_sale"."status" = 'RESERVED')) NOT VALID;
--> statement-breakpoint
ALTER TABLE "seat_sale" ADD CONSTRAINT "seat_sale_status_check" CHECK ("seat_sale"."status" in ('PENDING', 'SOLD', 'RETURNED', 'RESERVED')) NOT VALID;
--> statement-breakpoint
ALTER TABLE "seat_sale" ADD CONSTRAINT "seat_sale_channel_account_check" CHECK (("seat_sale"."channel" = 'ONLINE' and "seat_sale"."account_id" is not null) or ("seat_sale"."channel" in ('WALKUP', 'RESERVED') and "seat_sale"."account_id" is null)) NOT VALID;
