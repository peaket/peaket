-- 분마다 늘어난 판매 좌석 수(docs/streaming.md §4.3, SCR-026). 파트너 분당 판매의 지난 180분을 되짚을 때만 읽는다.
-- 세는 규칙은 rt.v_cumulative의 sold_seats와 같다. eventKey마다 가장 이른 Kafka 위치의 한 줄만 남기고, 좌석마다 그 차례로
-- SOLD가 되면 1을 더하고 SOLD에서 벗어나면 1을 뺀다. 그래서 모든 줄의 합은 늘 sold_seats다. 취소가 더 많은 분은 음수다.
-- from_ts는 분의 시작이어야 한다. 그 앞의 합은 minute이 1970-01-01 00:00:00(유닉스 0)인 한 줄이고, 변화가 0인 분은 줄이 없다.

CREATE OR REPLACE VIEW rt.v_sold_minute ON CLUSTER '{cluster}' AS
WITH
sale AS (
    SELECT event_key,
           any(seat_id) AS seat_id, any(type) AS type,
           min(kafka_offset) AS first_offset,
           min(occurred_at) AS changed_at
    FROM rt.sale_event
    WHERE event_id = {event_id:String} AND source = 'SEAT'
    GROUP BY event_key
),
step AS (
    SELECT changed_at,
           toInt64(type = 'SOLD') - toInt64(lagInFrame(type, 1, '') OVER (PARTITION BY seat_id ORDER BY first_offset ROWS BETWEEN 1 PRECEDING AND CURRENT ROW) = 'SOLD') AS change
    FROM sale
)
SELECT if(changed_at < {from_ts:DateTime64(3)}, toDateTime(0), toStartOfMinute(changed_at)) AS minute,
       sum(change) AS sold
FROM step
GROUP BY minute
HAVING sold != 0;
