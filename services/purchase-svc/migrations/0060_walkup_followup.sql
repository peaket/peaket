-- 매표소 뒤처리(ADR-0690·0691, docs/features/box-office.md §6.4·§8.2, docs/data.md walkup_*·compensation).
-- walkup_sale: 거절된 환불을 새 시도 번호로 다시 보내고, CS 처리함에 알렸는지 적는다. walkup_window: 끝나지 않은 판매를 알린 시각.
-- compensation: 매표소 표의 배상은 구매자 계정이 없어 비우고, 대신 접수한 관리 계정을 적는다.
-- 검사는 목록을 넓히거나 새 칸만 보므로 옛 줄은 모두 맞는다. NOT VALID로 걸고 0061이 다른 트랜잭션에서 검증한다(docs/devops.md §7.2).
ALTER TABLE "walkup_window" ADD COLUMN "unsettled_reported_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "walkup_sale" ADD COLUMN "refund_attempt" integer DEFAULT 0 NOT NULL,
  ADD COLUMN "refund_failed_at" timestamp with time zone,
  ADD COLUMN "refund_case_opened_at" timestamp with time zone,
  ADD COLUMN "refund_op_approval_id" uuid;
--> statement-breakpoint
ALTER TABLE "walkup_sale" DROP CONSTRAINT "walkup_sale_cancel_reason_check",
  ADD CONSTRAINT "walkup_sale_cancel_reason_check" CHECK ("walkup_sale"."cancel_reason" in ('MISTAKE', 'CUSTOMER', 'EVENT_CANCELLED', 'EVENT_POSTPONED')) NOT VALID;
--> statement-breakpoint
ALTER TABLE "walkup_sale_event" DROP CONSTRAINT "walkup_sale_event_kind_check",
  ADD CONSTRAINT "walkup_sale_event_kind_check" CHECK ("walkup_sale_event"."kind" in ('ENABLED', 'DISABLED', 'OPENED', 'CLOSED', 'HELD', 'COLLECTING', 'STOP_REQUESTED', 'SOLD', 'RELEASED', 'TICKETS_ISSUED', 'PRINTED', 'REISSUED', 'CANCELED', 'REFUND_DONE', 'REFUND_FAILED', 'REFUND_RESENT', 'REFUND_CONFIRMED')) NOT VALID;
--> statement-breakpoint
-- 이미 거절된 채 남은 환불도 CS 처리함에 오르게 한다
UPDATE "walkup_sale" SET "refund_failed_at" = "canceled_at" WHERE "refund_status" = 'FAILED';
--> statement-breakpoint
ALTER TABLE "compensation" ALTER COLUMN "account_id" DROP NOT NULL,
  ADD COLUMN "received_by" uuid;
--> statement-breakpoint
ALTER TABLE "compensation" ADD CONSTRAINT "compensation_payee_check" CHECK (("compensation"."account_id" is null) <> ("compensation"."received_by" is null)) NOT VALID;
