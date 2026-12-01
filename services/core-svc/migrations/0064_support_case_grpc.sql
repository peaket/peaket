-- F-06-5 ops-svc → core-svc SupportCaseService(core.proto)의 요청 멱등 칸.
-- ops-svc는 CS 처리함의 권한·감사 기록을 마친 뒤 request_id(감사 기록 ID)를 실어 부른다.
-- 같은 request_id에 같은 내용이면 처음 기록을 돌려주고, 다른 내용이면 ALREADY_EXISTS다.
-- 답변·진행 경과는 inquiry_message 한 줄이므로 그 표에 요청 지문을 둔다.
-- 닫기는 기록을 만들지 않으므로 inquiry에 마지막 닫기 요청을 둔다(같은 request_id를 다른 문의에 쓰면 유일 제약이 막는다).
ALTER TABLE "inquiry_message" ADD COLUMN "request_id" text;
--> statement-breakpoint
ALTER TABLE "inquiry_message" ADD COLUMN "request_hash" bytea;
--> statement-breakpoint
ALTER TABLE "inquiry_message" ADD CONSTRAINT "inquiry_message_request_pair_check"
  CHECK (("inquiry_message"."request_id" is null) = ("inquiry_message"."request_hash" is null));
--> statement-breakpoint
ALTER TABLE "inquiry_message" ADD CONSTRAINT "inquiry_message_request_hash_check"
  CHECK ("inquiry_message"."request_hash" is null or octet_length("inquiry_message"."request_hash") = 32);
--> statement-breakpoint
-- 요청 멱등 칸은 ops가 남기는 AGENT 기록에만 쓴다(팬 기록은 null).
ALTER TABLE "inquiry_message" ADD CONSTRAINT "inquiry_message_request_agent_check"
  CHECK ("inquiry_message"."request_id" is null or "inquiry_message"."author_kind" = 'AGENT');
--> statement-breakpoint
ALTER TABLE "inquiry_message" ADD CONSTRAINT "inquiry_message_request_id_key" UNIQUE ("request_id");
--> statement-breakpoint
ALTER TABLE "inquiry" ADD COLUMN "close_request_id" text;
--> statement-breakpoint
ALTER TABLE "inquiry" ADD COLUMN "close_request_hash" bytea;
--> statement-breakpoint
ALTER TABLE "inquiry" ADD CONSTRAINT "inquiry_close_request_pair_check"
  CHECK (("inquiry"."close_request_id" is null) = ("inquiry"."close_request_hash" is null));
--> statement-breakpoint
ALTER TABLE "inquiry" ADD CONSTRAINT "inquiry_close_request_hash_check"
  CHECK ("inquiry"."close_request_hash" is null or octet_length("inquiry"."close_request_hash") = 32);
--> statement-breakpoint
ALTER TABLE "inquiry" ADD CONSTRAINT "inquiry_close_request_closed_check"
  CHECK ("inquiry"."close_request_id" is null or "inquiry"."status" = 'CLOSED');
--> statement-breakpoint
ALTER TABLE "inquiry" ADD CONSTRAINT "inquiry_close_request_id_key" UNIQUE ("close_request_id");
--> statement-breakpoint
-- 테이블 단위 권한은 0061이 이미 준다(새 칸도 같은 INSERT·UPDATE 권한에 포함된다).
-- core_notify는 문의 표를 읽지 않고 발송 원장(notification_job·notification_inbox)만 쓴다. 권한을 넓히지 않는다.
-- core_app은 팬 경로에서 문의·기록을 읽고 쓰며, ops gRPC도 같은 앱 DB 연결(core_app)을 쓴다.
GRANT SELECT, INSERT, UPDATE ON "inquiry" TO core_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON "inquiry_message" TO core_app;
