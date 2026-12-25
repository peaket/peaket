-- 금액이 다른 결제의 자동 취소를 멈추는 스위치와 '확인하지 못함'을 알린 시각(ADR-0565, docs/features/payment.md §2).
-- 처음 값은 멈춤이다. 사람이 켜기 전 확인을 마친 뒤 푼다(RB-19). 빈 칸을 더하는 일이라 표를 훑지 않는다(docs/devops.md §7.2).
CREATE TABLE "payment_auto_cancel_control" (
	"kind" text PRIMARY KEY NOT NULL,
	"stopped" boolean NOT NULL,
	"reason" text NOT NULL,
	"changed_at" timestamp with time zone NOT NULL,
	"changed_by" text NOT NULL,
	CONSTRAINT "payment_auto_cancel_control_kind_check" CHECK ("payment_auto_cancel_control"."kind" IN ('AMOUNT_MISMATCH')),
	CONSTRAINT "payment_auto_cancel_control_reason_check" CHECK ("payment_auto_cancel_control"."reason" IN ('INITIAL', 'LIMIT', 'OPERATOR', 'RELEASED'))
);
--> statement-breakpoint
INSERT INTO "payment_auto_cancel_control" ("kind", "stopped", "reason", "changed_at", "changed_by") VALUES ('AMOUNT_MISMATCH', true, 'INITIAL', now(), 'migration');
--> statement-breakpoint
ALTER TABLE "payment" ADD COLUMN "mismatch_cancel_alerted_at" timestamp with time zone;
