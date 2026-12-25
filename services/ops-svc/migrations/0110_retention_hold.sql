-- 주문·굿즈·소명의 보전 표시 원장(ADR-0586, docs/data.md §6): 누가 무슨 근거로 걸었고, 누가 풀자고 했고, 누가 확인했는지.
-- 지울 때 보는 표시 자체는 purchase retention.order_hold와 core retention.record_hold에 있다.
CREATE TABLE "retention_hold" (
  "id" uuid PRIMARY KEY,
  "target_kind" text NOT NULL,
  "target_id" uuid NOT NULL,
  "reason" text NOT NULL,
  "document_ref" text NOT NULL,
  "note" text NOT NULL,
  "status" text NOT NULL,
  "created_by" uuid NOT NULL,
  "created_at" timestamp with time zone NOT NULL,
  "release_requested_by" uuid,
  "release_requested_at" timestamp with time zone,
  "release_note" text,
  "release_confirmed_by" uuid,
  "ended_at" timestamp with time zone,
  "updated_at" timestamp with time zone NOT NULL,
  "version" integer NOT NULL,
  "idempotency_key" uuid NOT NULL,
  "request_hash" text NOT NULL,
  CONSTRAINT "retention_hold_target_kind_check" CHECK ("target_kind" IN ('ORDER', 'MERCH_ORDER', 'APPEAL')),
  CONSTRAINT "retention_hold_reason_check" CHECK ("reason" IN ('DISPUTE', 'INVESTIGATION')),
  CONSTRAINT "retention_hold_status_check" CHECK ("status" IN ('SETTING', 'ACTIVE', 'RELEASE_REQUESTED', 'RELEASING', 'RELEASED', 'REJECTED')),
  CONSTRAINT "retention_hold_document_check" CHECK (char_length("document_ref") BETWEEN 1 AND 100),
  CONSTRAINT "retention_hold_note_check" CHECK (char_length("note") BETWEEN 1 AND 1000 AND (char_length("release_note") BETWEEN 1 AND 1000 OR "release_note" IS NULL)),
  -- 푸는 것은 두 사람이 한다. 코드가 틀려도 한 사람의 확인으로는 풀린 행이 생기지 않는다
  CONSTRAINT "retention_hold_two_people_check" CHECK ("status" NOT IN ('RELEASING', 'RELEASED') OR ("release_requested_by" IS NOT NULL AND "release_confirmed_by" IS NOT NULL AND "release_requested_by" <> "release_confirmed_by")),
  CONSTRAINT "retention_hold_ended_check" CHECK (("status" IN ('RELEASED', 'REJECTED')) = ("ended_at" IS NOT NULL))
);
--> statement-breakpoint
-- 같은 기록에 열린 표시는 하나다
CREATE UNIQUE INDEX "retention_hold_open_uq" ON "retention_hold" ("target_kind", "target_id") WHERE "status" IN ('SETTING', 'ACTIVE', 'RELEASE_REQUESTED', 'RELEASING');
--> statement-breakpoint
CREATE UNIQUE INDEX "retention_hold_idempotency_uq" ON "retention_hold" ("created_by", "idempotency_key");
--> statement-breakpoint
CREATE INDEX "retention_hold_status_idx" ON "retention_hold" ("status", "id" DESC);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "retention_hold" TO ops_app;
--> statement-breakpoint
-- 0015의 기본 권한이 새 표에 지우기를 준다. 걸고 푼 기록은 앱이 지우지 못한다
REVOKE DELETE, TRUNCATE ON "retention_hold" FROM ops_app;
