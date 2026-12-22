-- 파트너 콘솔 알림함(SCR-062, ADR-0509, docs/data.md partner_inbox·partner_inbox_read, notify §4.17).
-- 표 둘을 더하기만 한다. 앞 판의 코드는 이 표를 모르므로 함께 돌아도 된다. 목록·지우기 인덱스는 0088이 동시 생성으로 만든다.
-- 운영(core_ops)과 발송기(core_notify)는 넣기만, 파트너(core_partner)는 제 판매자의 알림 읽기와 읽음 넣기만, 정비(core_maintenance)는 고르기와 지우기만 한다.
-- 이메일·전화·계좌·금액·웹훅 주소·비밀은 두지 않는다.
CREATE TABLE "partner_inbox" (
	"id" uuid PRIMARY KEY NOT NULL,
	"promoter_id" uuid NOT NULL,
	"logical_key" text NOT NULL,
	"kind" text NOT NULL,
	"vars" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"target_id" uuid,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "partner_inbox_promoter_logical_key_uq" UNIQUE("promoter_id", "logical_key"),
	CONSTRAINT "partner_inbox_id_promoter_uq" UNIQUE("id", "promoter_id"),
	CONSTRAINT "partner_inbox_kind_check" CHECK ("kind" in ('SALE_REVIEW_APPROVED', 'SALE_REVIEW_REJECTED', 'SELLER_CHANGE_DECIDED', 'WEBHOOK_DELIVERY_FAILED', 'WEBHOOK_DISABLED', 'PAYOUT_POSTPONED')),
	CONSTRAINT "partner_inbox_logical_key_check" CHECK (char_length("logical_key") between 1 and 200),
	CONSTRAINT "partner_inbox_promoter_id_fk" FOREIGN KEY ("promoter_id") REFERENCES "promoter"("id") ON DELETE no action ON UPDATE no action
);
--> statement-breakpoint
-- 외래 키가 판매자까지 가리켜 남의 알림에 제 판매자로 읽음을 넣지 못한다. 알림이 지워지면 읽음도 함께 지워진다
CREATE TABLE "partner_inbox_read" (
	"notification_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"promoter_id" uuid NOT NULL,
	"read_at" timestamp with time zone NOT NULL,
	CONSTRAINT "partner_inbox_read_pk" PRIMARY KEY("notification_id", "account_id"),
	CONSTRAINT "partner_inbox_read_notification_fk" FOREIGN KEY ("notification_id", "promoter_id") REFERENCES "partner_inbox"("id", "promoter_id") ON DELETE cascade ON UPDATE no action
);
--> statement-breakpoint
ALTER TABLE "partner_inbox" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "partner_inbox_read" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
-- 0004의 기본 권한으로 새 표는 core_app이 읽을 수 있게 태어난다. 팬 경로는 이 표에 닿지 않으므로 거둔다
REVOKE SELECT, INSERT, UPDATE, DELETE, TRUNCATE ON "partner_inbox", "partner_inbox_read" FROM core_app, core_partner, core_ops, core_notify;
--> statement-breakpoint
GRANT INSERT ON "partner_inbox" TO core_ops, core_notify;
--> statement-breakpoint
GRANT SELECT ("id", "promoter_id", "kind", "vars", "target_id", "created_at") ON "partner_inbox" TO core_partner;
--> statement-breakpoint
GRANT SELECT, INSERT ON "partner_inbox_read" TO core_partner;
--> statement-breakpoint
GRANT SELECT ("id", "created_at"), DELETE ON "partner_inbox" TO core_maintenance;
--> statement-breakpoint
-- 판매자 정보 변경·웹훅 발송·지급 연기의 트랜잭션은 app.tenant_id를 걸지 않는다. 그래서 넣기는 판매자로 좁히지 않는다(두 역할은 모든 판매자를 다룬다)
CREATE POLICY "partner_inbox_source_insert" ON "partner_inbox" FOR INSERT TO core_ops, core_notify
  WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY "partner_inbox_partner_read" ON "partner_inbox" FOR SELECT TO core_partner
  USING ("promoter_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "partner_inbox_maintenance_read" ON "partner_inbox" FOR SELECT TO core_maintenance
  USING (true);
--> statement-breakpoint
CREATE POLICY "partner_inbox_maintenance_delete" ON "partner_inbox" FOR DELETE TO core_maintenance
  USING (true);
--> statement-breakpoint
CREATE POLICY "partner_inbox_read_partner_read" ON "partner_inbox_read" FOR SELECT TO core_partner
  USING ("promoter_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "partner_inbox_read_partner_insert" ON "partner_inbox_read" FOR INSERT TO core_partner
  WITH CHECK ("promoter_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
