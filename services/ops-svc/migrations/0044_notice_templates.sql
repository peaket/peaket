-- F-03-5(OPS-410): 대기실 공지 템플릿(명령 7) 표. docs/data.md §2 notice_template·notice_template_approval.
-- 검토 중(IN_REVIEW)으로 시작하고 commander가 네 언어를 모두 확인해 승인(APPROVED)한다. 승인 뒤 문구를 고치면 다시 IN_REVIEW다.
-- (created_by, idempotency_key)가 만들기 멱등 범위이고, template_id(slug)는 만든 뒤 바꾸지 않는다.
-- 승인 기록은 상태 저장과 같은 트랜잭션에 넣는다. 행 지우기는 주지 않는다(승인·감사 근거).
CREATE TABLE "notice_template" (
  "id" uuid PRIMARY KEY,
  "template_id" text NOT NULL,
  "title" text NOT NULL,
  "texts" jsonb NOT NULL,
  "status" text DEFAULT 'IN_REVIEW' NOT NULL,
  "approved_by" text,
  "approved_role" text,
  "approved_at" timestamp with time zone,
  "last_used_at" timestamp with time zone,
  "version" integer DEFAULT 1 NOT NULL,
  "created_by" text NOT NULL,
  "created_by_role" text NOT NULL,
  "idempotency_key" uuid NOT NULL,
  "request_hash" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL,
  CONSTRAINT "notice_template_status_check" CHECK ("status" in ('IN_REVIEW', 'APPROVED')),
  CONSTRAINT "notice_template_version_check" CHECK ("version" > 0),
  CONSTRAINT "notice_template_title_check" CHECK (char_length("title") between 1 and 60)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "notice_template_template_id_uq" ON "notice_template" USING btree ("template_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "notice_template_created_idempotency_uq" ON "notice_template" USING btree ("created_by", "idempotency_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "notice_template_status_created_idx" ON "notice_template" USING btree ("status", "created_at");
--> statement-breakpoint
CREATE TABLE "notice_template_approval" (
  "id" uuid PRIMARY KEY,
  "template_id" uuid NOT NULL,
  "reviewed_version" integer NOT NULL,
  "approved_version" integer NOT NULL,
  "approved_by" text NOT NULL,
  "approved_role" text NOT NULL,
  "approved_at" timestamp with time zone NOT NULL,
  CONSTRAINT "notice_template_approval_versions_check" CHECK ("reviewed_version" > 0 and "approved_version" > "reviewed_version")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "notice_template_approval_template_at_idx" ON "notice_template_approval" USING btree ("template_id", "approved_at");
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "notice_template" TO ops_app;
-- 승인 기록은 넣기만 한다(고치기·지우기 없음). 상태 저장과 같은 트랜잭션에 넣는다.
GRANT SELECT, INSERT ON "notice_template_approval" TO ops_app;
-- 0015의 ALTER DEFAULT PRIVILEGES가 새 표에 DELETE를 미리 준다. 승인·감사 근거는 지우지 않으므로 되돌린다.
REVOKE DELETE ON "notice_template", "notice_template_approval" FROM ops_app;
