-- PRF-175(BAT-012) 닫힌 주문에 과금(CHARGED_ON_CLOSED_ORDER) CS 건 후보 표. 정본: docs/features/payment.md §2 '닫힌 주문에 과금', ADR-0106 결정 3, ADR-0400.
-- 결제 결과 반영이 그 까닭으로 보류할 때 주문마다 한 번 넣고(주문 ID 기본 키), 발권 실행기 틱 끝이 ops-svc에 건을 연 뒤 2xx를 받은 시각을 적는다.
-- 좌석·계정·금액은 두지 않는다. 새 표라 잠금 걱정이 없다.
CREATE TABLE "charged_closed_order_case" (
	"order_id" uuid PRIMARY KEY NOT NULL,
	"event_type" text NOT NULL,
	"detected_at" timestamp with time zone NOT NULL,
	"case_opened_at" timestamp with time zone,
	CONSTRAINT "charged_closed_order_case_event_type_check" CHECK ("charged_closed_order_case"."event_type" in ('APPROVED', 'AWAITING_DEPOSIT'))
);
--> statement-breakpoint
ALTER TABLE "charged_closed_order_case" ADD CONSTRAINT "charged_closed_order_case_order_id_purchase_order_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."purchase_order"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "charged_closed_order_case_open_idx" ON "charged_closed_order_case" USING btree ("detected_at") WHERE "charged_closed_order_case"."case_opened_at" is null;
