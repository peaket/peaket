-- P9 매표소 판매 불일치(ADR-0648, docs/features/box-office.md §5·§6): 매표소 판매(walkup_sale)와 결제 원장·좌석 판매 행이 어긋난다.
-- charged_not_sold: 돈을 받은 지 정한 시간(P3과 같은 enqueue_within)이 지났는데 판매가 SOLD·CANCELED가 아니다.
-- sold_without_charge: SOLD인데 금액이 같은 살아 있는 승인이 없다.
-- refund_mismatch: 돌려준 돈이 취소에 적은 환불액보다 많거나(취소하지 않은 판매면 0원), 환불이 끝났다고 적었는데 덜 돌려줬다.
-- seat_missing: SOLD인데 그 좌석의 판매 행이 SOLD로 남아 있지 않다(다른 사람에게 또 팔릴 수 있다).
WITH prm AS (SELECT * FROM pg_temp.inv_params),
paid AS (
  SELECT p.*, greatest(p.approved_at, (SELECT max(e.occurred_at) FROM pg_temp.payment_event e WHERE e.payment_id = p.id AND e.type = 'RESOLVED')) AS known_at
  FROM pg_temp.payment p
  JOIN pg_temp.walkup_sale s ON s.id = p.order_id
),
bad AS (
  SELECT s.id, format('charged_not_sold status=%s payment=%s', s.status, p.id) AS detail
  FROM pg_temp.walkup_sale s JOIN paid p ON p.order_id = s.id CROSS JOIN prm
  WHERE s.status NOT IN ('SOLD', 'CANCELED') AND p.status IN ('APPROVED', 'PARTIAL_CANCELED') AND prm.as_of > p.known_at + prm.enqueue_within
  UNION ALL
  SELECT s.id, format('sold_without_charge amount=%s', s.amount)
  FROM pg_temp.walkup_sale s
  WHERE s.status = 'SOLD' AND NOT EXISTS (SELECT 1 FROM paid p WHERE p.order_id = s.id AND p.status IN ('APPROVED', 'PARTIAL_CANCELED') AND p.amount = s.amount)
  UNION ALL
  SELECT s.id, format('refund_mismatch ledger=%s refund=%s refund_status=%s', p.cancelled_amount, coalesce(s.refund_amount, 0), coalesce(s.refund_status, 'none'))
  FROM pg_temp.walkup_sale s JOIN paid p ON p.order_id = s.id
  WHERE s.status IN ('SOLD', 'CANCELED')
    AND (p.cancelled_amount > coalesce(s.refund_amount, 0) OR (s.refund_status = 'DONE' AND p.cancelled_amount < s.refund_amount))
  UNION ALL
  SELECT s.id, format('seat_missing seat=%s', i.seat_id)
  FROM pg_temp.walkup_sale s JOIN pg_temp.walkup_sale_item i ON i.sale_id = s.id
  WHERE s.status = 'SOLD' AND NOT EXISTS (SELECT 1 FROM pg_temp.seat_sale x WHERE x.order_id = s.id AND x.seat_id = i.seat_id AND x.status = 'SOLD')
)
SELECT id::text AS subject, detail FROM bad ORDER BY 1, 2;
