-- 고객 문의 표(core DB inquiry·inquiry_message, docs/data.md §2 '고객 문의', FR-069·ADR-0066).
-- core-svc support 모듈이 팬 경로(gw-fan)로 받는다. 문의 본문은 첫 inquiry_message(FAN·MESSAGE)이고
-- 추가 문의·진행 경과·답변이 같은 표에 시간 순으로 쌓인다. 첨부는 받지 않는다.
-- 접수 번호 Q-YYMM-NNNN은 유일하고, 상태는 RECEIVED|IN_PROGRESS|ANSWERED|CLOSED다.
-- purge_at은 닫힌 뒤 3년(전자상거래법 시행령 §6①4호)이다. 닫힐 때 support 모듈이 닫힌 시각 + 3년으로 적는다.
CREATE TABLE "inquiry" (
	"id" uuid PRIMARY KEY NOT NULL,
	"number" text NOT NULL,
	"account_id" uuid NOT NULL,
	"category" text NOT NULL,
	"order_ref" text,
	"title" text NOT NULL,
	"status" text DEFAULT 'RECEIVED' NOT NULL,
	"case_id" uuid,
	"created_at" timestamp with time zone NOT NULL,
	"answered_at" timestamp with time zone,
	"fan_viewed_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"purge_at" timestamp with time zone,
	CONSTRAINT "inquiry_number_key" UNIQUE ("number"),
	CONSTRAINT "inquiry_number_check" CHECK ("inquiry"."number" ~ '^Q-[0-9]{4}-[0-9]{4}$'),
	CONSTRAINT "inquiry_category_check" CHECK ("inquiry"."category" in ('BOOKING_PAYMENT', 'CANCEL_REFUND', 'TRANSFER', 'ENTRY', 'ACCOUNT', 'AUTOMATED_DECISION', 'SELLER_DISPUTE', 'MINOR_CONTRACT_CANCEL', 'MERCH', 'MODERATION_APPEAL', 'RESALE_POST_REPORT', 'OTHER')),
	CONSTRAINT "inquiry_status_check" CHECK ("inquiry"."status" in ('RECEIVED', 'IN_PROGRESS', 'ANSWERED', 'CLOSED')),
	CONSTRAINT "inquiry_title_length_check" CHECK (char_length("title") between 5 and 50),
	CONSTRAINT "inquiry_closed_check" CHECK (("inquiry"."status" = 'CLOSED') = ("inquiry"."closed_at" is not null)),
	CONSTRAINT "inquiry_purge_check" CHECK (("inquiry"."status" = 'CLOSED') = ("inquiry"."purge_at" is not null)),
	CONSTRAINT "inquiry_purge_after_check" CHECK ("inquiry"."purge_at" is null or "inquiry"."purge_at" > "inquiry"."closed_at")
);
--> statement-breakpoint
CREATE INDEX "inquiry_account_created_idx" ON "inquiry" USING btree ("account_id","created_at");
--> statement-breakpoint
CREATE TABLE "inquiry_message" (
	"id" uuid PRIMARY KEY NOT NULL,
	"inquiry_id" uuid NOT NULL,
	"author_kind" text NOT NULL,
	"kind" text NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "inquiry_message_inquiry_id_fk" FOREIGN KEY ("inquiry_id") REFERENCES "inquiry"("id") ON DELETE cascade,
	CONSTRAINT "inquiry_message_author_check" CHECK ("inquiry_message"."author_kind" in ('FAN', 'AGENT', 'SYSTEM')),
	CONSTRAINT "inquiry_message_kind_check" CHECK ("inquiry_message"."kind" in ('MESSAGE', 'PROGRESS', 'ANSWER')),
	CONSTRAINT "inquiry_message_body_length_check" CHECK (char_length("body") between 1 and 2000),
	CONSTRAINT "inquiry_message_role_check" CHECK (
		("inquiry_message"."author_kind" = 'FAN' and "inquiry_message"."kind" = 'MESSAGE' and char_length("inquiry_message"."body") between 10 and 2000)
		or ("inquiry_message"."author_kind" = 'AGENT' and "inquiry_message"."kind" in ('PROGRESS', 'ANSWER'))
		or "inquiry_message"."author_kind" = 'SYSTEM')
);
--> statement-breakpoint
CREATE INDEX "inquiry_message_inquiry_created_idx" ON "inquiry_message" USING btree ("inquiry_id","created_at","id");
--> statement-breakpoint
-- 팬 경로(core_app): 자기 문의를 넣고·읽고·상태를 고친다(닫기·본 시각). 계정 ID는 앱이 세션에서 정한다.
GRANT SELECT, INSERT, UPDATE ON "inquiry" TO core_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON "inquiry_message" TO core_app;
--> statement-breakpoint
-- 접수·추가 문의는 같은 트랜잭션의 Outbox에 CS 처리함 건 요청을 넣는다(asyncapi support.cases-requested).
-- core-svc의 첫 Outbox 쓰기라 아직 core_app에 넣기 권한이 없다. 표와 seq 기본값에 필요한 권한만 준다.
GRANT INSERT ON "outbox" TO core_app;
--> statement-breakpoint
GRANT USAGE, SELECT ON SEQUENCE "outbox_seq" TO core_app;
--> statement-breakpoint
-- 멱등 작업 둘(접수·추가 문의)을 idempotency_record 작업 목록과 core_app 행 보안 정책에 더한다(guidelines §4, IR-06).
ALTER TABLE "idempotency_record" DROP CONSTRAINT IF EXISTS "idempotency_record_operation_check";
--> statement-breakpoint
ALTER TABLE "idempotency_record" ADD CONSTRAINT "idempotency_record_operation_check" CHECK ("idempotency_record"."operation" in ('CREATE_PRODUCTION', 'CREATE_PRODUCTION_EVENT', 'CREATE_MERCH_ORDER', 'START_MERCH_PAYMENT', 'ACCEPT_MERCH_PAYMENT', 'CREATE_TICKET_ADDON', 'CANCEL_MERCH_ORDER', 'RETURN_MERCH_ORDER', 'SHOP_CANCEL_REFUND_ACCOUNT', 'CREATE_OPS_PROMOTER', 'CREATE_OPS_PROMOTER_CONTRACT_CHANGE', 'CREATE_APPEAL', 'CREATE_INQUIRY', 'CREATE_INQUIRY_MESSAGE'));
--> statement-breakpoint
DROP POLICY IF EXISTS "idempotency_record_app_read" ON "idempotency_record";
--> statement-breakpoint
CREATE POLICY "idempotency_record_app_read" ON "idempotency_record" FOR SELECT TO core_app
  USING ("operation" IN ('CREATE_MERCH_ORDER', 'START_MERCH_PAYMENT', 'ACCEPT_MERCH_PAYMENT', 'CREATE_TICKET_ADDON', 'CANCEL_MERCH_ORDER', 'RETURN_MERCH_ORDER', 'SHOP_CANCEL_REFUND_ACCOUNT', 'CREATE_APPEAL', 'CREATE_INQUIRY', 'CREATE_INQUIRY_MESSAGE'));
--> statement-breakpoint
DROP POLICY IF EXISTS "idempotency_record_app_insert" ON "idempotency_record";
--> statement-breakpoint
CREATE POLICY "idempotency_record_app_insert" ON "idempotency_record" FOR INSERT TO core_app
  WITH CHECK ("operation" IN ('CREATE_MERCH_ORDER', 'START_MERCH_PAYMENT', 'ACCEPT_MERCH_PAYMENT', 'CREATE_TICKET_ADDON', 'CANCEL_MERCH_ORDER', 'RETURN_MERCH_ORDER', 'SHOP_CANCEL_REFUND_ACCOUNT', 'CREATE_APPEAL', 'CREATE_INQUIRY', 'CREATE_INQUIRY_MESSAGE'));
--> statement-breakpoint
DROP POLICY IF EXISTS "idempotency_record_app_update" ON "idempotency_record";
--> statement-breakpoint
CREATE POLICY "idempotency_record_app_update" ON "idempotency_record" FOR UPDATE TO core_app
  USING ("operation" IN ('CREATE_MERCH_ORDER', 'START_MERCH_PAYMENT', 'ACCEPT_MERCH_PAYMENT', 'CREATE_TICKET_ADDON', 'CANCEL_MERCH_ORDER', 'RETURN_MERCH_ORDER', 'SHOP_CANCEL_REFUND_ACCOUNT', 'CREATE_APPEAL', 'CREATE_INQUIRY', 'CREATE_INQUIRY_MESSAGE'))
  WITH CHECK ("operation" IN ('CREATE_MERCH_ORDER', 'START_MERCH_PAYMENT', 'ACCEPT_MERCH_PAYMENT', 'CREATE_TICKET_ADDON', 'CANCEL_MERCH_ORDER', 'RETURN_MERCH_ORDER', 'SHOP_CANCEL_REFUND_ACCOUNT', 'CREATE_APPEAL', 'CREATE_INQUIRY', 'CREATE_INQUIRY_MESSAGE'));
