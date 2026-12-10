-- PRF-175-FIX D14 보상 실패 CS 건(ADR-0423 결정 9, docs/features/payment.md §2 '보상 세 걸음의 첫 구현', docs/data.md order_compensation). 감독이 준 번호 0048.
-- 보상이 FAILED로 끝나면 보상 실행기 틱 끝이 ops-svc CS 처리함에 '환급 실패'(REFUND_FAILED·category COMPENSATION) 건을 열고, 2xx를 받은 시각을 이 칸에 적는다.
-- 이미 FAILED인 옛 행도 칸이 비어 첫 틱에 열린다. 빈 값 허용·기본값 없는 칸이라 표를 다시 쓰지 않는다.
-- 색인은 FAILED이면서 건을 열지 않은 행만 담는 부분 색인이다(작은 표, 열 후보를 FAILED 시각·주문 ID 차례로 고른다).
-- 표 정의는 src/modules/booking/adapters/db/schema.ts다. 앞 스냅샷을 drizzle-kit이 읽지 못해(0047과 같다) SQL과 스냅샷 meta/0048_snapshot.json을 손으로 맞췄다.
ALTER TABLE "order_compensation" ADD COLUMN IF NOT EXISTS "failure_case_opened_at" timestamp with time zone;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "order_compensation_failure_case_idx" ON "order_compensation" USING btree ("updated_at","order_id") WHERE "order_compensation"."status" = 'FAILED' and "order_compensation"."failure_case_opened_at" is null;
