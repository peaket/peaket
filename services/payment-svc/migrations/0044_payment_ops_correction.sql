CREATE TABLE "payment_ops_correction" (
	"approval_id" uuid PRIMARY KEY NOT NULL,
	"domain" text NOT NULL,
	"target_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"payment_id" uuid NOT NULL,
	"cancellation_id" text NOT NULL,
	"attempt" integer NOT NULL,
	"amount" integer NOT NULL,
	"pg" text NOT NULL,
	"result" jsonb NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"corrected_at" timestamp with time zone NOT NULL,
	CONSTRAINT "payment_ops_correction_attempt_key" UNIQUE("payment_id","cancellation_id","attempt"),
	CONSTRAINT "payment_ops_correction_domain_check" CHECK ("payment_ops_correction"."domain" IN ('TICKET', 'GOODS')),
	CONSTRAINT "payment_ops_correction_pg_check" CHECK ("payment_ops_correction"."pg" IN ('TOSS', 'PORTONE', 'SIMULATOR')),
	CONSTRAINT "payment_ops_correction_attempt_check" CHECK ("payment_ops_correction"."attempt" >= 0 AND "payment_ops_correction"."attempt" <= 3),
	CONSTRAINT "payment_ops_correction_amount_check" CHECK ("payment_ops_correction"."amount" > 0)
);
