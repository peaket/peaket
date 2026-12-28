-- 탈퇴한 사람이 판매 중인 회차에서 산 수를, 다시 가입한 계정의 1인 한도에 이으려고 남기는 연결(ADR-0633, docs/data.md withdrawn_buyer).
-- 산 수는 옮겨 적지 않고 그 계정의 purchase_quota.used를 읽는다. 판매가 끝나면 지운다.
CREATE TABLE "withdrawn_buyer" (
	"event_id" uuid NOT NULL,
	"pid" text NOT NULL,
	"account_id" uuid NOT NULL,
	"delete_at" timestamp with time zone NOT NULL,
	CONSTRAINT "withdrawn_buyer_pkey" PRIMARY KEY("event_id","pid","account_id")
);
--> statement-breakpoint
CREATE INDEX "withdrawn_buyer_delete_idx" ON "withdrawn_buyer" ("delete_at");
