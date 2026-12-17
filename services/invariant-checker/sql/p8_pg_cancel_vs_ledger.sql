-- P8 환불 불일치(결제사 취소와 결제 원장, D18-3): 승인된 결제사 기록(rec_pg_charge.approved_at IS NOT NULL)의
-- 취소 누적액 합(canceled_amount)과 결제 원장 누적 취소액(payment.cancelled_amount)을 결제사·주문별로 두 방향으로 견준다.
-- 결제사 기록은 P2·P6처럼 PORTONE의 order_ref에서 'pay-' 접두어를 벗겨 주문 ID와 맞춘다.
-- 입금 전 취소(payment.failure_category = 'DEPOSIT_CANCELED')는 결제사에 취소가 보여도 원장이 늘지 않으므로 뺀다.
-- 승인 기록이 없고 원장 취소액도 0이면 견줄 것이 없어 넣지 않는다. 승인 기록이 없는데 원장 취소액이 있으면 ledger_gt_pg다.
WITH pg AS (
  SELECT CASE WHEN r.pg = 'PORTONE' THEN regexp_replace(r.order_ref, '^pay-', '') ELSE r.order_ref END AS order_ref,
         r.pg,
         count(*) AS charges,
         coalesce(sum(r.canceled_amount), 0) AS canceled_sum
    FROM pg_temp.rec_pg_charge r
   WHERE r.approved_at IS NOT NULL
   GROUP BY 1, 2
),
ledger AS (
  SELECT p.order_id, p.pg, p.order_kind, p.cancelled_amount
    FROM pg_temp.payment p
   WHERE p.failure_category IS DISTINCT FROM 'DEPOSIT_CANCELED'
)
SELECT l.order_id::text AS subject,
       format('kind=%s ledger=%s pg_canceled=%s pg_records=%s pg=%s order_kind=%s',
              CASE WHEN coalesce(g.canceled_sum, 0) > l.cancelled_amount THEN 'pg_gt_ledger' ELSE 'ledger_gt_pg' END,
              l.cancelled_amount, coalesce(g.canceled_sum, 0), coalesce(g.charges, 0), l.pg, l.order_kind) AS detail
  FROM ledger l
  LEFT JOIN pg g ON g.order_ref = l.order_id::text AND g.pg = l.pg
 WHERE (g.charges IS NOT NULL OR l.cancelled_amount > 0)
   AND coalesce(g.canceled_sum, 0) <> l.cancelled_amount
 ORDER BY 1;
