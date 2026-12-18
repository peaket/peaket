CREATE TABLE "order_cancellation_refund_op" (
	"approval_id" uuid PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"cancellation_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"amount" integer NOT NULL,
	"attempt" integer NOT NULL,
	"requested_by" text,
	"approved_by" text,
	"result" jsonb NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "order_cancellation_refund_op_kind_check" CHECK ("order_cancellation_refund_op"."kind" in ('REFUND_RESEND', 'REFUND_CONFIRM')),
	CONSTRAINT "order_cancellation_refund_op_amount_check" CHECK ("order_cancellation_refund_op"."amount" > 0),
	CONSTRAINT "order_cancellation_refund_op_attempt_check" CHECK ("order_cancellation_refund_op"."attempt" >= 0 and "order_cancellation_refund_op"."attempt" <= 3)
);
