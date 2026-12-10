-- F-03-5(OPS-410): 파트너 긴급 공지 발송 이력 표. docs/data.md §2 partner_notice.
-- (sent_by, idempotency_key)가 보내기 멱등 범위다. 발송은 알림 쪽에 맡기고 접수 직후 recipient_count는 null이다.
-- 본문에는 팬 개인정보·개별 주문·봇 탐지 세부를 싣지 않는다(POL-022 작성 안내). 행 지우기는 주지 않는다(발송 이력).
CREATE TABLE "partner_notice" (
  "id" uuid PRIMARY KEY,
  "target_kind" text NOT NULL,
  "event_id" uuid,
  "phase" text NOT NULL,
  "title" text NOT NULL,
  "body" text NOT NULL,
  "channels" jsonb NOT NULL,
  "sent_by" text NOT NULL,
  "sent_by_role" text NOT NULL,
  "sent_at" timestamp with time zone NOT NULL,
  "recipient_count" integer,
  "version" integer DEFAULT 1 NOT NULL,
  "idempotency_key" uuid NOT NULL,
  "request_hash" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL,
  CONSTRAINT "partner_notice_target_check" CHECK ("target_kind" in ('ALL', 'EVENT')),
  CONSTRAINT "partner_notice_event_check" CHECK (("target_kind" = 'ALL' and "event_id" is null) or ("target_kind" = 'EVENT' and "event_id" is not null)),
  CONSTRAINT "partner_notice_phase_check" CHECK ("phase" in ('OCCURRED', 'ONGOING', 'RESOLVED')),
  CONSTRAINT "partner_notice_title_check" CHECK (char_length("title") between 1 and 40),
  CONSTRAINT "partner_notice_body_check" CHECK (char_length("body") between 1 and 500),
  CONSTRAINT "partner_notice_channels_check" CHECK (jsonb_typeof("channels") = 'array' and jsonb_array_length("channels") >= 1),
  CONSTRAINT "partner_notice_recipient_check" CHECK ("recipient_count" is null or "recipient_count" >= 0),
  CONSTRAINT "partner_notice_version_check" CHECK ("version" > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "partner_notice_sent_idempotency_uq" ON "partner_notice" USING btree ("sent_by", "idempotency_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "partner_notice_sent_at_idx" ON "partner_notice" USING btree ("sent_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "partner_notice_event_sent_idx" ON "partner_notice" USING btree ("event_id", "sent_at");
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "partner_notice" TO ops_app;
-- 0015의 ALTER DEFAULT PRIVILEGES가 새 표에 DELETE를 미리 준다. 발송 이력은 지우지 않으므로 되돌린다.
REVOKE DELETE ON "partner_notice" FROM ops_app;
