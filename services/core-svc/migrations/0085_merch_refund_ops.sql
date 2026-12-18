CREATE TABLE "merch_refund_op" (
	"approval_id" uuid PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"refund_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"cancellation_id" uuid NOT NULL,
	"amount" integer NOT NULL,
	"attempt" integer NOT NULL,
	"requested_by" text,
	"approved_by" text,
	"result" jsonb NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "merch_refund_op_kind_check" CHECK ("merch_refund_op"."kind" in ('REFUND_RESEND', 'REFUND_CONFIRM')),
	CONSTRAINT "merch_refund_op_amount_check" CHECK ("merch_refund_op"."amount" > 0),
	CONSTRAINT "merch_refund_op_attempt_check" CHECK ("merch_refund_op"."attempt" >= 0 and "merch_refund_op"."attempt" <= 3)
);
--> statement-breakpoint
GRANT SELECT, INSERT ON "merch_refund_op" TO core_app;
--> statement-breakpoint
REVOKE SELECT, INSERT, UPDATE, DELETE, TRUNCATE ON "merch_refund_op" FROM core_partner, core_ops;
--> statement-breakpoint
ALTER TABLE "merch_refund_op" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS "merch_refund_op_app_all" ON "merch_refund_op";
--> statement-breakpoint
CREATE POLICY "merch_refund_op_app_all" ON "merch_refund_op" FOR ALL TO core_app USING (true) WITH CHECK (true);
