-- P5 결제-발권 불일치 ③ 승인 없는 발권(docs/features/payment.md §8 '발권은 됐는데 결제가 승인되지 않은 경우 0건', verification §2.1 payment ③):
-- 매표소 종이 표는 주문 대신 매표소 판매(walkup_sale)에 이어진다. 판매 ID가 결제 원장의 order_id다(ADR-0648).
-- 유보석에서 0원으로 발행한 살아 있는 초대권(invitation ISSUED)의 표는 결제가 없으므로 뺀다(ADR-0712).
-- 유효 티켓인데 그 주문에 살아 있는 승인(APPROVED·PARTIAL_CANCELED)이 없거나, 티켓을 낸 주문이 없거나, 그 티켓의 예매 취소가 환불까지 끝났다.
WITH valid AS (
  SELECT t.id FROM pg_temp.ticket t WHERE t.status IN ('ISSUED', 'ACTIVE', 'TRANSFER_PENDING', 'CANCEL_REQUESTED', 'FLAGGED')
    AND NOT EXISTS (SELECT 1 FROM pg_temp.invitation v WHERE v.ticket_id = t.id AND v.status = 'ISSUED')
),
linked AS (
  SELECT v.id AS ticket_id, coalesce(i.order_id, w.sale_id) AS order_id
  FROM valid v
  LEFT JOIN pg_temp.order_item i ON i.ticket_id = v.id
  LEFT JOIN pg_temp.walkup_sale_item w ON w.ticket_id = v.id
)
SELECT l.ticket_id::text AS subject,
       CASE
         WHEN l.order_id IS NULL THEN 'no_order'
         WHEN EXISTS (SELECT 1 FROM pg_temp.order_cancellation c WHERE c.ticket_id = l.ticket_id AND c.status = 'REFUNDED') THEN format('refunded_cancellation order=%s', l.order_id)
         ELSE format('no_live_approval order=%s', l.order_id)
       END AS detail
FROM linked l
WHERE l.order_id IS NULL
   OR NOT EXISTS (SELECT 1 FROM pg_temp.payment p WHERE p.order_id = l.order_id AND p.status IN ('APPROVED', 'PARTIAL_CANCELED'))
   OR EXISTS (SELECT 1 FROM pg_temp.order_cancellation c WHERE c.ticket_id = l.ticket_id AND c.status = 'REFUNDED')
ORDER BY 1;
