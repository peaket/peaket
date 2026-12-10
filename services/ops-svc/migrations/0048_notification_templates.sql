-- SCR-073(ADR-0391): 알림 템플릿 판·사건 표. docs/data.md §2 notification_template·notification_template_event.
-- 문안은 코드에 있고 이 표에는 해시·스냅숏·상태·제공자 ID·사건만 둔다. 실제 수신자 개인정보는 넣지 않는다.
-- (kind, locale, version)이 유일하고 (kind, locale)마다 ACTIVE는 하나다(부분 유일 인덱스).
CREATE TABLE "notification_template" (
  "id" uuid PRIMARY KEY,
  "kind" text NOT NULL,
  "locale" text NOT NULL,
  "version" integer NOT NULL,
  "status" text DEFAULT 'DRAFT' NOT NULL,
  "template_code" text NOT NULL,
  "channel_id" text NOT NULL,
  "category_code" text,
  "message_type" text DEFAULT 'BA' NOT NULL,
  "emphasize_type" text DEFAULT 'NONE' NOT NULL,
  "buttons" jsonb NOT NULL,
  "security_flag" boolean DEFAULT false NOT NULL,
  "content_sha256" text NOT NULL,
  "git_sha" text NOT NULL,
  "body_snapshot" text NOT NULL,
  "fallback_body_snapshot" text NOT NULL,
  "provider" text,
  "provider_template_id" text,
  "provider_status" text,
  "reject_reason_code" text,
  "review_checklist_version" text,
  "reviewed_by" text,
  "submitted_by" text,
  "activated_by" text,
  "created_at" timestamp with time zone NOT NULL,
  "reviewed_at" timestamp with time zone,
  "submitted_at" timestamp with time zone,
  "provider_decided_at" timestamp with time zone,
  "activated_at" timestamp with time zone,
  "retired_at" timestamp with time zone,
  CONSTRAINT "notification_template_locale_check" CHECK ("locale" in ('ko', 'en', 'ja', 'zh')),
  CONSTRAINT "notification_template_version_check" CHECK ("version" > 0),
  CONSTRAINT "notification_template_status_check" CHECK ("status" in ('DRAFT', 'IN_REVIEW', 'READY', 'SUBMITTED', 'APPROVED', 'REJECTED', 'ACTIVE', 'RETIRED', 'SUSPENDED')),
  CONSTRAINT "notification_template_message_type_check" CHECK ("message_type" in ('BA', 'EX', 'AD', 'MI')),
  CONSTRAINT "notification_template_emphasize_type_check" CHECK ("emphasize_type" in ('NONE', 'TEXT', 'IMAGE', 'ITEM_LIST')),
  CONSTRAINT "notification_template_kind_check" CHECK (char_length("kind") between 1 and 64),
  CONSTRAINT "notification_template_content_sha256_check" CHECK ("content_sha256" ~ '^[a-f0-9]{64}$'),
  CONSTRAINT "notification_template_provider_status_check" CHECK ("provider_status" is null or "provider_status" in ('PENDING', 'INSPECTING', 'APPROVED', 'REJECTED', 'SUSPENDED', 'DELETED', 'UNKNOWN')),
  CONSTRAINT "notification_template_reject_reason_check" CHECK ("reject_reason_code" is null or "reject_reason_code" in ('CONTENT_PROHIBITED', 'AD_UNDECLARED', 'VARIABLE_INVALID', 'LINK_INVALID', 'LENGTH', 'DUPLICATE', 'PROVIDER_TEMPORARY', 'OTHER'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "notification_template_version_uq" ON "notification_template" USING btree ("kind", "locale", "version");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "notification_template_provider_code_uq" ON "notification_template" USING btree ("provider", "template_code");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "notification_template_provider_id_uq" ON "notification_template" USING btree ("provider", "provider_template_id") WHERE "provider_template_id" IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "notification_template_active_uq" ON "notification_template" USING btree ("kind", "locale") WHERE "status" = 'ACTIVE';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "notification_template_status_created_idx" ON "notification_template" USING btree ("status", "created_at");
--> statement-breakpoint
CREATE TABLE "notification_template_event" (
  "seq" bigserial NOT NULL,
  "id" uuid PRIMARY KEY,
  "template_id" uuid NOT NULL,
  "event" text NOT NULL,
  "actor_id" text,
  "reason_code" text,
  "note" text,
  "content_sha256" text,
  "created_at" timestamp with time zone NOT NULL,
  CONSTRAINT "notification_template_event_event_check" CHECK ("event" in ('REGISTERED', 'REVIEW_REQUESTED', 'REVIEW_APPROVED', 'REVIEW_REJECTED', 'SUBMITTED', 'PROVIDER_APPROVED', 'PROVIDER_REJECTED', 'ACTIVATED', 'RETIRED', 'SUSPENDED')),
  CONSTRAINT "notification_template_event_note_check" CHECK ("note" is null or char_length("note") between 1 and 1000),
  CONSTRAINT "notification_template_event_sha256_check" CHECK ("content_sha256" is null or "content_sha256" ~ '^[a-f0-9]{64}$')
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "notification_template_event_template_seq_idx" ON "notification_template_event" USING btree ("template_id", "seq");
--> statement-breakpoint
-- bigserial의 시퀀스는 표와 따로 권한이 필요하다. ops_app은 넣기만 하고 시퀀스 값을 받아 쓴다.
GRANT USAGE, SELECT ON SEQUENCE "notification_template_event_seq_seq" TO ops_app;
--> statement-breakpoint
-- SCR-073 멱등 작업 이름을 더한다(0014·0039의 검사 목록). 0040 이후 이 검사를 바꾼 마이그레이션은 없다.
ALTER TABLE idempotency_record DROP CONSTRAINT IF EXISTS idempotency_record_operation_check;
--> statement-breakpoint
ALTER TABLE idempotency_record ADD CONSTRAINT idempotency_record_operation_check CHECK (operation IN (
  'CREATE_EVENT_CANCELLATION', 'CREATE_PARTNER_EVENT_CANCELLATION', 'CREATE_BOT_REVIEW_JUDGEMENT',
  'CREATE_OPS_COMMAND', 'DECIDE_VERIFICATION_APPEAL', 'CREATE_FRAUD_CASE', 'CREATE_FRAUD_APPEAL_REQUEST',
  'CREATE_FRAUD_CLUSTER_RUN', 'CREATE_FRAUD_ACTION_REQUEST', 'CLEAR_FRAUD_CASE',
  'CREATE_EVIDENCE_BUNDLE', 'CHANGE_EVIDENCE_HOLD', 'REQUEST_EVIDENCE_HOLD_END', 'CONFIRM_EVIDENCE_HOLD_END',
  'CREATE_EVIDENCE_EXPORT', 'CREATE_EXTERNAL_POST',
  'CREATE_OPS_NOTIFICATION_TEMPLATE', 'REVIEW_OPS_NOTIFICATION_TEMPLATE', 'SUBMIT_OPS_NOTIFICATION_TEMPLATE',
  'ACTIVATE_OPS_NOTIFICATION_TEMPLATE', 'RETIRE_OPS_NOTIFICATION_TEMPLATE'
));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "notification_template" TO ops_app;
-- 사건 기록은 넣기만 한다(고치기·지우기 없음). 상태 저장과 같은 트랜잭션에 넣는다.
GRANT SELECT, INSERT ON "notification_template_event" TO ops_app;
-- 0015의 ALTER DEFAULT PRIVILEGES가 새 표에 DELETE를 미리 준다. 판·사건은 지우지 않으므로 되돌린다.
REVOKE DELETE ON "notification_template", "notification_template_event" FROM ops_app;
