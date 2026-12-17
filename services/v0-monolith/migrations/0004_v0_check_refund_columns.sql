-- 불변식 검사기 P7·P8이 읽는 칸을 v0 검사 뷰(v0_check)에도 둔다(docs/features/payment.md '불변식 검사', D18-3).
-- 검사기가 읽는 표·칸·형은 services/invariant-checker/src/tables.ts가 원본이다. drizzle-kit generate --custom으로 만든 손 마이그레이션이다.
-- CREATE OR REPLACE VIEW는 기존 칸을 그대로 두고 끝에만 칸을 더할 수 있으므로 새 칸은 맨 뒤에 둔다.
-- v0에는 환불이 없어 order_cancellation은 빈 뷰이고 payment.cancelled_amount는 늘 0, failure_category는 빈 값이다.
CREATE OR REPLACE VIEW v0_check.order_cancellation AS
  SELECT NULL::uuid AS id, NULL::uuid AS order_id, NULL::uuid AS ticket_id, NULL::text AS status, NULL::bigint AS refund_amount WHERE false;
--> statement-breakpoint
CREATE OR REPLACE VIEW v0_check.payment AS
  SELECT p.payment_id AS id, p.order_id, md5(p.event_id)::uuid AS event_id, p.pg, p.amount::bigint AS amount, p.status, p.approved_at,
         'TICKET'::text AS order_kind, 0::bigint AS cancelled_amount, NULL::text AS failure_category
  FROM public.v0_payment p;
