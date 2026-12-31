-- 추가 오픈(ADR-0707, docs/data.md event_extra_open): 기획사가 빼 둔 좌석을 처음 판매 뒤에 정한 시각에 한꺼번에 여는 예정.
-- 한 회차에 예정은 하나다. 지난 예정도 SCHEDULED로 남으므로 '하나'는 공연 행을 잠근 등록이 지킨다. 색인은 같은 시각이 두 번 들어가는 것만 막는다
CREATE TABLE "event_extra_open" (
	"id" uuid PRIMARY KEY NOT NULL,
	"event_id" uuid NOT NULL,
	"promoter_id" uuid NOT NULL,
	"opens_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'SCHEDULED' NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"cancelled_by" uuid,
	"cancelled_side" text,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" text,
	CONSTRAINT "event_extra_open_event_fk" FOREIGN KEY ("event_id") REFERENCES "event"("id"),
	CONSTRAINT "event_extra_open_status_check" CHECK ("status" in ('SCHEDULED', 'CANCELLED')),
	CONSTRAINT "event_extra_open_side_check" CHECK ("cancelled_side" in ('PARTNER', 'PEAKET')),
	CONSTRAINT "event_extra_open_reason_check" CHECK (char_length("cancel_reason") between 1 and 500),
	CONSTRAINT "event_extra_open_cancelled_check" CHECK (("status" = 'CANCELLED') = ("cancelled_at" is not null and "cancelled_by" is not null and "cancelled_side" is not null))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "event_extra_open_scheduled_uq" ON "event_extra_open" USING btree ("event_id", "opens_at") WHERE "status" = 'SCHEDULED';
--> statement-breakpoint
CREATE INDEX "event_extra_open_opens_idx" ON "event_extra_open" USING btree ("opens_at") WHERE "status" = 'SCHEDULED';
--> statement-breakpoint
CREATE INDEX "event_extra_open_event_idx" ON "event_extra_open" USING btree ("event_id", "created_at");
--> statement-breakpoint
-- 등록과 취소를 ops 감사로 보내는 기록. 예정과 같은 트랜잭션에서 남기고, 보낸 뒤 보낸 시각을 적는다(0185 event_open_delay와 같은 방식)
CREATE TABLE "event_extra_open_change" (
	"id" uuid PRIMARY KEY NOT NULL,
	"extra_open_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"promoter_id" uuid NOT NULL,
	"change" text NOT NULL,
	"opens_at" timestamp with time zone NOT NULL,
	"reason" text,
	"changed_by" uuid NOT NULL,
	"changed_by_role" text NOT NULL,
	"changed_at" timestamp with time zone NOT NULL,
	"audit_sent_at" timestamp with time zone,
	"audit_refused_count" integer DEFAULT 0 NOT NULL,
	"audit_failed_at" timestamp with time zone,
	CONSTRAINT "event_extra_open_change_open_fk" FOREIGN KEY ("extra_open_id") REFERENCES "event_extra_open"("id"),
	CONSTRAINT "event_extra_open_change_change_check" CHECK ("change" in ('SCHEDULED', 'CANCELLED')),
	CONSTRAINT "event_extra_open_change_role_check" CHECK ("changed_by_role" in ('partner_admin', 'commander')),
	CONSTRAINT "event_extra_open_change_refused_check" CHECK ("audit_refused_count" >= 0)
);
--> statement-breakpoint
CREATE INDEX "event_extra_open_change_unsent_idx" ON "event_extra_open_change" USING btree ("changed_at") WHERE "audit_sent_at" is null and "audit_failed_at" is null;
--> statement-breakpoint
CREATE INDEX "event_extra_open_change_open_idx" ON "event_extra_open_change" USING btree ("extra_open_id");
--> statement-breakpoint
ALTER TABLE "event_extra_open" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "event_extra_open_change" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "event_extra_open_partner_tenant" ON "event_extra_open" FOR ALL TO core_partner
  USING ("promoter_id" = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK ("promoter_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "event_extra_open_change_partner_insert" ON "event_extra_open_change" FOR INSERT TO core_partner
  WITH CHECK ("promoter_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "event_extra_open_ops" ON "event_extra_open" FOR ALL TO core_ops USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY "event_extra_open_change_ops" ON "event_extra_open_change" FOR ALL TO core_ops USING (true) WITH CHECK (true);
--> statement-breakpoint
-- 공연 상세, 알림 계획, 온세일 일정 목록(core_app)과 전산망 재전송 미루기(core_maintenance)는 시각과 상태만 본다
CREATE POLICY "event_extra_open_read" ON "event_extra_open" FOR SELECT TO core_app, core_maintenance USING (true);
--> statement-breakpoint
REVOKE ALL ON "event_extra_open", "event_extra_open_change" FROM core_app;
--> statement-breakpoint
GRANT SELECT ("event_id", "opens_at", "status") ON "event_extra_open" TO core_app, core_maintenance;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ("status", "cancelled_by", "cancelled_side", "cancelled_at", "cancel_reason") ON "event_extra_open" TO core_partner, core_ops;
--> statement-breakpoint
GRANT INSERT ON "event_extra_open_change" TO core_partner;
--> statement-breakpoint
-- 적은 사유와 사람은 고치지 못하고 보내기 칸만 고친다
GRANT SELECT, INSERT, UPDATE ("audit_sent_at", "audit_refused_count", "audit_failed_at") ON "event_extra_open_change" TO core_ops;
--> statement-breakpoint
-- 다른 공연을 등록하거나 오픈을 옮길 때 예정된 추가 오픈도 '이미 있는 오픈'으로 센다(0004의 함수에 더한다)
CREATE OR REPLACE FUNCTION public_open_times(p_from timestamptz, p_to timestamptz, p_exclude uuid)
RETURNS TABLE (open_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT o.open_at
  FROM (
    SELECT e.id, e.open_at FROM public.event e WHERE e.open_at >= p_from AND e.open_at <= p_to
    UNION ALL
    SELECT x.event_id, x.opens_at FROM public.event_extra_open x WHERE x.status = 'SCHEDULED' AND x.opens_at >= p_from AND x.opens_at <= p_to
  ) o
  JOIN public.event e ON e.id = o.id
  JOIN public.production p ON p.id = e.production_id
  WHERE e.production_id <> p_exclude
    AND e.status <> 'CANCELLED'
    AND p.sale_approved_at IS NOT NULL
    AND p.sale_review <> 'SUSPENDED'
$$;
--> statement-breakpoint
-- 알림 종류와 발송 단계를 넓힌다. 옛 줄은 모두 맞으므로 NOT VALID로 걸고 0188이 따로 검증한다(docs/devops.md §7.2)
ALTER TABLE "partner_inbox" DROP CONSTRAINT IF EXISTS "partner_inbox_kind_check",
  ADD CONSTRAINT "partner_inbox_kind_check" CHECK ("kind" in ('SALE_REVIEW_APPROVED', 'SALE_REVIEW_REJECTED', 'SELLER_CHANGE_DECIDED', 'WEBHOOK_DELIVERY_FAILED', 'WEBHOOK_DISABLED', 'PAYOUT_POSTPONED', 'SETTLEMENT_NOTIFIED', 'PAYOUT_COMPLETED', 'EVENT_CANCELLATION_DECIDED', 'URGENT_NOTICE', 'PRODUCTION_IMAGE_TAKEN_DOWN', 'PRODUCTION_IMAGE_RESTORED', 'PAYOUT_ACCOUNT_CHANGED', 'PAYOUT_FAILED', 'PAYOUT_HELD', 'MERCH_RETURN_REQUESTED', 'BOX_OFFICE_UNSETTLED', 'EVENT_OPEN_DELAYED', 'EXTRA_OPEN_CANCELLED')) NOT VALID;
--> statement-breakpoint
ALTER TABLE "notification_broadcast" DROP CONSTRAINT IF EXISTS "notification_broadcast_phase_check",
  ADD CONSTRAINT "notification_broadcast_phase_check" CHECK ("phase" in ('OPEN_EMAIL', 'OPEN_VERIFY_PUSH', 'OPEN_LOBBY_PUSH', 'OPEN_CANCELLED_EMAIL', 'OPEN_DELAYED_PUSH', 'OPEN_DELAYED_EMAIL', 'EXTRA_OPEN_EMAIL', 'EXTRA_OPEN_PUSH', 'CANCEL_PUSH', 'CANCEL_EMAIL')) NOT VALID;
