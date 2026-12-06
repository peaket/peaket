-- F-06-9 GAT-252-cs: 알림 실패 CS 건 열기 대기열(notify §4.10.1, ADR-0109의 임대 꼴).
-- 발송 워커가 DEAD·EXPIRED 예매 확정 이메일을 끝낼 때 같은 트랜잭션에서 한 행을 넣는다.
-- 배송 ID·까닭·제공자 결과 코드·시각·시도/임대/오류 분류만 있고 주소·전화번호·본문·주문 ID는 없다.
CREATE TABLE "notification_cs_case_job" (
	"event_key" text PRIMARY KEY,
	"delivery_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"provider" text,
	"result_code" text,
	"occurred_at" timestamptz NOT NULL,
	"status" text NOT NULL DEFAULT 'PENDING',
	"attempts" integer NOT NULL DEFAULT 0,
	"next_attempt_at" timestamptz NOT NULL,
	"lease_until" timestamptz,
	"last_error" text,
	"created_at" timestamptz NOT NULL,
	"updated_at" timestamptz NOT NULL,
	"completed_at" timestamptz,
	CONSTRAINT "notification_cs_case_job_status_check" CHECK ("status" in ('PENDING', 'RETRYING', 'DONE', 'DEAD')),
	CONSTRAINT "notification_cs_case_job_reason_check" CHECK ("reason" in ('BOUNCED', 'COMPLAINED', 'DEAD', 'EXPIRED')),
	CONSTRAINT "notification_cs_case_job_provider_check" CHECK ("provider" is null or "provider" in ('ses', 'solapi')),
	CONSTRAINT "notification_cs_case_job_attempts_check" CHECK ("attempts" >= 0),
	CONSTRAINT "notification_cs_case_job_event_key_check" CHECK (char_length("event_key") between 1 and 200),
	CONSTRAINT "notification_cs_case_job_error_check" CHECK ("last_error" is null or char_length("last_error") <= 64)
);
--> statement-breakpoint
CREATE INDEX "notification_cs_case_job_due_idx" ON "notification_cs_case_job" ("next_attempt_at") WHERE "status" in ('PENDING', 'RETRYING');
--> statement-breakpoint
CREATE INDEX "notification_cs_case_job_delivery_idx" ON "notification_cs_case_job" ("delivery_id");
--> statement-breakpoint
-- 발송기: 넣고, 집고, 상태·시도·임대·완료 칸만 고친다. 지우기는 정비 역할만 한다.
GRANT SELECT, INSERT, UPDATE ON "notification_cs_case_job" TO core_notify;
--> statement-breakpoint
GRANT SELECT, DELETE ON "notification_cs_case_job" TO core_maintenance;
--> statement-breakpoint
-- 팬·앱 경로(core_app)는 이 표를 읽지 않는다. 0004의 기본 SELECT(ALTER DEFAULT PRIVILEGES)를 회수하고,
-- 뒤에 기본 권한이 늘어도 쓰기 권한이 생기지 않게 INSERT·UPDATE·DELETE도 함께 회수한다(0033 promoter_contract와 같은 꼴).
REVOKE SELECT, INSERT, UPDATE, DELETE ON "notification_cs_case_job" FROM core_app;
