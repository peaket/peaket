-- P7 환불 불일치(취소 행과 결제 원장, D18-3): 결제 원장 누적 취소액(payment.cancelled_amount)과
-- TICKET 주문의 취소 행(order_cancellation) 합을 두 방향으로 견준다.
-- active = VOIDED가 아닌 취소 행 합(REQUESTED·REFUND_PENDING·REFUNDED), refunded = REFUNDED 행 합.
-- 원장 > active면 ledger_gt_rows(이중 환불·행 없는 원장 취소), refunded > 원장이면 refunded_gt_ledger(덜 준 환불).
-- COMPENSATED 주문과 MERCH 결제는 대상이 아니다. 대상 상태가 아니어도 VOIDED가 아닌 취소 행이 있으면 본다.
WITH c AS (
  SELECT order_id,
         count(*) FILTER (WHERE status <> 'VOIDED') AS active_count,
         coalesce(sum(refund_amount) FILTER (WHERE status <> 'VOIDED'), 0) AS active_sum,
         coalesce(sum(refund_amount) FILTER (WHERE status = 'REFUNDED'), 0) AS refunded_sum
    FROM pg_temp.order_cancellation
   GROUP BY order_id
)
SELECT p.order_id::text AS subject,
       format('kind=%s ledger=%s active=%s refunded=%s order_status=%s',
              CASE WHEN p.cancelled_amount > coalesce(c.active_sum, 0) THEN 'ledger_gt_rows' ELSE 'refunded_gt_ledger' END,
              p.cancelled_amount, coalesce(c.active_sum, 0), coalesce(c.refunded_sum, 0), coalesce(o.status, 'none')) AS detail
  FROM pg_temp.payment p
  LEFT JOIN pg_temp.purchase_order o ON o.id = p.order_id
  LEFT JOIN c ON c.order_id = p.order_id
 WHERE p.order_kind = 'TICKET'
   AND coalesce(o.status, '') <> 'COMPENSATED'
   AND (o.status IN ('CONFIRMED', 'PARTIALLY_REFUNDED', 'REFUNDED') OR coalesce(c.active_count, 0) > 0)
   AND (p.cancelled_amount > coalesce(c.active_sum, 0) OR coalesce(c.refunded_sum, 0) > p.cancelled_amount)
 ORDER BY 1;
