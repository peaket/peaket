-- 탈퇴 회원 거래·분쟁 기록의 보존 전용 스키마(docs/data.md §6 '탈퇴 회원 거래 기록의 보존 전용 스키마', FR-044, ADR-0555).
-- 굿즈 수령인(5년)과 소명 본문(처리 뒤 3년)을 옮긴다. 문의는 닫힌 뒤 기한(ADR-0551)에 원래 표에서 지워 여기로 옮기지 않는다.
CREATE SCHEMA IF NOT EXISTS "retention";
--> statement-breakpoint
CREATE TABLE "retention"."merch_order_recipient" (
	"order_id" uuid PRIMARY KEY NOT NULL REFERENCES "merch_order" ("id") ON DELETE CASCADE,
	"recipient_name" text,
	"recipient_phone" text,
	"delivery_address" text,
	"moved_at" timestamp with time zone NOT NULL,
	"delete_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX "merch_order_recipient_delete_idx" ON "retention"."merch_order_recipient" ("delete_at");
--> statement-breakpoint
CREATE TABLE "retention"."appeal_body" (
	"appeal_id" uuid PRIMARY KEY NOT NULL REFERENCES "appeal" ("id") ON DELETE CASCADE,
	"body" text NOT NULL,
	"moved_at" timestamp with time zone NOT NULL,
	"delete_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX "appeal_body_delete_idx" ON "retention"."appeal_body" ("delete_at");
--> statement-breakpoint
-- 탈퇴를 마친 계정. 옮길 것이 남지 않으면 행을 지운다
CREATE TABLE "retention"."withdrawn_account" (
	"account_id" uuid PRIMARY KEY NOT NULL,
	"withdrawn_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
-- 분쟁·수사로 기한이 지나도 지우지 않을 기록. 원래 행을 외래 키로 잡아, 지우는 중인 행에는 표시를 넣지 못하고 기다린다
CREATE TABLE "retention"."record_hold" (
	"merch_order_id" uuid UNIQUE REFERENCES "merch_order" ("id") ON DELETE CASCADE,
	"appeal_id" uuid UNIQUE REFERENCES "appeal" ("id") ON DELETE CASCADE,
	"reason" text NOT NULL,
	"held_at" timestamp with time zone NOT NULL,
	CONSTRAINT "record_hold_one_check" CHECK (num_nonnulls("merch_order_id", "appeal_id") = 1),
	CONSTRAINT "record_hold_reason_check" CHECK ("reason" IN ('DISPUTE', 'INVESTIGATION'))
);
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'core_retention_reader') THEN
    CREATE ROLE "core_retention_reader" NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'core_retention_reader' AND (rolsuper OR rolbypassrls)) THEN
    RAISE EXCEPTION 'core_retention_reader 역할은 SUPERUSER·BYPASSRLS가 없어야 한다';
  END IF;
END
$$;
--> statement-breakpoint
REVOKE ALL ON SCHEMA "retention" FROM PUBLIC;
--> statement-breakpoint
GRANT USAGE ON SCHEMA "public", "retention" TO "core_retention_reader";
--> statement-breakpoint
GRANT SELECT ON "retention"."merch_order_recipient", "retention"."appeal_body" TO "core_retention_reader";
--> statement-breakpoint
-- 앱은 넣고 기한 뒤 지우기만 한다. 옮긴 내용은 읽지 못한다
GRANT USAGE ON SCHEMA "retention" TO "core_app";
--> statement-breakpoint
GRANT SELECT ("order_id", "delete_at"), INSERT, DELETE ON "retention"."merch_order_recipient" TO "core_app";
--> statement-breakpoint
GRANT SELECT ("appeal_id", "delete_at"), INSERT, DELETE ON "retention"."appeal_body" TO "core_app";
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "retention"."withdrawn_account" TO "core_app";
--> statement-breakpoint
GRANT SELECT ON "retention"."record_hold" TO "core_app";
--> statement-breakpoint
-- 부정 예매 소명 알림 상태를 지울 때, 결정을 기다리는 소명이 있는지 본다(본문은 읽지 못한다)
GRANT SELECT ("account_id", "kind", "target_id", "status") ON "appeal" TO "core_maintenance";
