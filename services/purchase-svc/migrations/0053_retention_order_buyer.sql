-- 탈퇴 회원 예매자 정보의 보존 전용 스키마(docs/data.md §6 '탈퇴 회원 거래 기록의 보존 전용 스키마', FR-044, ADR-0555).
-- 탈퇴하면 purchase_order의 이름·연락처를 옮기고 원래 칸을 비운다. 5년이 지나면 여기서 지운다.
CREATE SCHEMA IF NOT EXISTS "retention";
--> statement-breakpoint
CREATE TABLE "retention"."order_buyer" (
	"order_id" uuid PRIMARY KEY NOT NULL REFERENCES "purchase_order" ("id") ON DELETE CASCADE,
	"buyer_name" text,
	"buyer_phone" text,
	"moved_at" timestamp with time zone NOT NULL,
	"delete_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX "order_buyer_delete_idx" ON "retention"."order_buyer" ("delete_at");
--> statement-breakpoint
-- 탈퇴를 마친 계정. 옮길 것이 남지 않으면 행을 지운다
CREATE TABLE "retention"."withdrawn_account" (
	"account_id" uuid PRIMARY KEY NOT NULL,
	"withdrawn_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
-- 분쟁·수사로 기한이 지나도 지우지 않을 주문. 주문 행을 외래 키로 잡아, 지우는 중인 주문에는 표시를 넣지 못하고 기다린다
CREATE TABLE "retention"."order_hold" (
	"order_id" uuid PRIMARY KEY NOT NULL REFERENCES "purchase_order" ("id") ON DELETE CASCADE,
	"reason" text NOT NULL,
	"held_at" timestamp with time zone NOT NULL,
	CONSTRAINT "order_hold_reason_check" CHECK ("reason" IN ('DISPUTE', 'INVESTIGATION'))
);
--> statement-breakpoint
-- 옮긴 내용을 읽는 단 하나의 역할. 수사기관 자료 추출만 이 역할로 바꿔 읽는다(ADR-0430)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'purchase_retention_reader') THEN
    CREATE ROLE "purchase_retention_reader" NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'purchase_retention_reader' AND (rolsuper OR rolbypassrls)) THEN
    RAISE EXCEPTION 'purchase_retention_reader 역할은 SUPERUSER·BYPASSRLS가 없어야 한다';
  END IF;
END
$$;
--> statement-breakpoint
REVOKE ALL ON SCHEMA "retention" FROM PUBLIC;
--> statement-breakpoint
GRANT USAGE ON SCHEMA "public", "retention" TO "purchase_retention_reader";
--> statement-breakpoint
GRANT SELECT ON "retention"."order_buyer" TO "purchase_retention_reader";
--> statement-breakpoint
GRANT SELECT ("id", "account_id", "booking_no", "created_at", "buyer_name", "buyer_phone") ON "purchase_order" TO "purchase_retention_reader";
