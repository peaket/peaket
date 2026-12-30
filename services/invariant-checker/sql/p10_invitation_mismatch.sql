-- P10 초대권 불일치(ADR-0712·0713, docs/features/reserved-seats.md §5): 발행된 초대권(invitation ISSUED)인데 그 좌석의 유보 줄(seat_sale RESERVED)이 없다.
-- 그러면 같은 좌석이 팬에게도 팔릴 수 있다. 끝난 초대권의 살아 있는 표는 결제 없는 유효 티켓이라 P5가 찾는다.
SELECT i.id::text AS subject, format('seat_not_reserved reservation=%s', i.reservation_id) AS detail
FROM pg_temp.invitation i
WHERE i.status = 'ISSUED' AND NOT EXISTS (SELECT 1 FROM pg_temp.seat_sale s WHERE s.order_id = i.reservation_id AND s.status = 'RESERVED')
ORDER BY 1;
