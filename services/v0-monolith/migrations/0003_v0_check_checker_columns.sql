-- 불변식 검사기가 0002 뒤에 더한 칸 둘과 표 하나를 v0 검사 뷰에도 둔다(docs/features/payment.md '불변식 검사', CIFIX-2 계획 2.3).
-- 검사기가 읽는 표·칸·형은 services/invariant-checker/src/tables.ts가 원본이다. drizzle-kit generate --custom으로 만든 손 마이그레이션이다.
-- CREATE OR REPLACE VIEW는 기존 칸을 그대로 두고 끝에만 칸을 더할 수 있으므로 새 칸은 맨 뒤에 둔다.
-- order_event.from_status: 같은 주문 바로 앞 사건(seq 차례)의 to_status이고 첫 사건은 빈 값이다(P4 발권 기한의 기준 시각).
CREATE OR REPLACE VIEW v0_check.order_event AS
  SELECT e.order_id, e.seq, e.to_status, e.occurred_at,
         lag(e.to_status) OVER (PARTITION BY e.order_id ORDER BY e.seq) AS from_status
  FROM public.v0_order_event e;
--> statement-breakpoint
-- payment.order_kind: v0에는 굿즈 결제가 없어 늘 TICKET이다(P3·P4는 TICKET 결제만 본다, ADR-0299 결정 1).
CREATE OR REPLACE VIEW v0_check.payment AS
  SELECT p.payment_id AS id, p.order_id, md5(p.event_id)::uuid AS event_id, p.pg, p.amount::bigint AS amount, p.status, p.approved_at,
         'TICKET'::text AS order_kind
  FROM public.v0_payment p;
--> statement-breakpoint
-- payment_event: v0는 결과 모름을 FAILED로 끝내고 해소하지 않아 RESOLVED 사건이 없다(빈 뷰, 칸·형은 검사기가 읽는 payment-svc 표대로: seq는 bigint).
CREATE VIEW v0_check.payment_event AS
  SELECT NULL::uuid AS payment_id, NULL::bigint AS seq, NULL::text AS type, NULL::timestamptz AS occurred_at WHERE false;
