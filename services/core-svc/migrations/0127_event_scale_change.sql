-- 판매 승인 뒤 회차 규모 올리기의 사유와 한 사람(POL-030, ADR-0078, docs/data.md event_scale_change).
-- 감사 로그는 ops-svc에 있다. 규모와 같은 트랜잭션에서 여기 남기고, 보낸 뒤 보낸 시각을 적는다(판매자 정보 변경 결정과 같은 방식, F-07-9-audit).
CREATE TABLE "event_scale_change" (
	"id" uuid PRIMARY KEY NOT NULL,
	"event_id" uuid NOT NULL,
	"promoter_id" uuid NOT NULL,
	"from_scale" text,
	"to_scale" text NOT NULL,
	"reason" text NOT NULL,
	"interval_exception" boolean NOT NULL,
	"changed_by" uuid NOT NULL,
	"changed_by_role" text NOT NULL,
	"changed_at" timestamp with time zone NOT NULL,
	"audit_sent_at" timestamp with time zone,
	"audit_refused_count" integer DEFAULT 0 NOT NULL,
	"audit_failed_at" timestamp with time zone,
	CONSTRAINT "event_scale_change_event_fk" FOREIGN KEY ("event_id") REFERENCES "event"("id"),
	CONSTRAINT "event_scale_change_scale_check" CHECK (("from_scale" is null or "from_scale" in ('LARGE', 'MEDIUM', 'SMALL')) and "to_scale" in ('LARGE', 'MEDIUM')),
	CONSTRAINT "event_scale_change_reason_check" CHECK (char_length("reason") between 1 and 500),
	CONSTRAINT "event_scale_change_role_check" CHECK ("changed_by_role" in ('operator', 'commander')),
	CONSTRAINT "event_scale_change_refused_check" CHECK ("audit_refused_count" >= 0)
);
--> statement-breakpoint
CREATE INDEX "event_scale_change_event_idx" ON "event_scale_change" USING btree ("event_id");
--> statement-breakpoint
CREATE INDEX "event_scale_change_unsent_idx" ON "event_scale_change" USING btree ("changed_at") WHERE "audit_sent_at" is null and "audit_failed_at" is null;
--> statement-breakpoint
ALTER TABLE "event_scale_change" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "event_scale_change_ops" ON "event_scale_change" FOR ALL TO core_ops USING (true) WITH CHECK (true);
--> statement-breakpoint
-- 적은 사유와 사람은 고치지 못하고 보내기 칸만 고친다
GRANT SELECT, INSERT, UPDATE ("audit_sent_at", "audit_refused_count", "audit_failed_at") ON "event_scale_change" TO core_ops;
