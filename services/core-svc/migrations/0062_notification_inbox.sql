-- F-06-10 알림함 표(core DB notification_inbox, docs/features/notify.md §4.11, docs/data.md §2 ⑥, ADR-0390, SCR-072).
-- 논리 알림 하나에 항목 하나다. (account_id, logical_key)가 유일이고 logical_key는 채널을 뺀 키다.
-- 저장하는 칸은 계정·논리 키·종류·분류·대상·문구 변수·문안 판·만든 시각·읽은 시각뿐이다.
-- 주소·전화번호·본문·판매자 정보는 넣지 않는다. 제목·본문은 읽을 때 템플릿과 catalog로 만든다.
-- 1년 [가정] 뒤 created_at 기준 묶음 삭제, 탈퇴하면 바로 지운다. 병합은 대표 계정으로 옮긴다(ADR-0390).
CREATE TABLE "notification_inbox" (
	"id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"logical_key" text NOT NULL,
	"kind" text NOT NULL,
	"category" text NOT NULL,
	"target_ref" text,
	"vars" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"template_version" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"read_at" timestamp with time zone,
	CONSTRAINT "notification_inbox_account_logical_key_uq" UNIQUE("account_id","logical_key"),
	CONSTRAINT "notification_inbox_category_check" CHECK ("notification_inbox"."category" in ('BOOKING', 'PAYMENT', 'CANCEL_REFUND', 'TRANSFER', 'ENTRY', 'SUPPORT', 'SECURITY', 'EVENT_ALERT', 'AD'))
);
--> statement-breakpoint
-- 목록은 계정별 최근 순(created_at DESC, id), 안 읽은 수는 read_at IS NULL 부분 인덱스로 센다.
CREATE INDEX "notification_inbox_account_created_idx" ON "notification_inbox" USING btree ("account_id","created_at" DESC,"id");
--> statement-breakpoint
CREATE INDEX "notification_inbox_account_unread_idx" ON "notification_inbox" USING btree ("account_id") WHERE "notification_inbox"."read_at" is null;
--> statement-breakpoint
-- 팬 경로(core_app): 본인 알림함을 읽고 읽음 표시(read_at)를 바꾼다. 넣기·지우기는 주지 않는다.
GRANT SELECT, UPDATE ON "notification_inbox" TO core_app;
--> statement-breakpoint
-- 발송기(core_notify): 알림 intake가 논리 알림 하나를 넣는다(정본 §2 ⑥·§4.11). 읽기·읽음 표시는 core_app 몫이다.
GRANT INSERT ON "notification_inbox" TO core_notify;
