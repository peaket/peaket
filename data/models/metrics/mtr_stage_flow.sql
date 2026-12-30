{{ config(materialized='view') }}
-- 단계별로 남은 수와 걸러낸 수(analytics §8.2, ADR-0666, F-04-25): 현재 판의 회차마다 열두 줄(단계 여섯, 걸러낸 까닭 여섯).
-- source_ok가 0이면 0이 아니라 셀 수 없는 것이다. 걸린 시간은 바로 앞 단계(APPROVED만 첫 좌석 잡기)부터이고 합과 사람 수로 둔다
with lines as (
    select x.1 as kind, x.2 as line, x.3 as step from (select arrayJoin([
        ('STAGE', 'ENTERED', 1), ('STAGE', 'ADMITTED', 2), ('STAGE', 'FIRST_HOLD', 3), ('STAGE', 'PAYMENT_ACCEPTED', 4), ('STAGE', 'APPROVED', 5), ('STAGE', 'ISSUED', 6),
        ('FILTERED', 'CHALLENGE_FAILED', 1), ('FILTERED', 'TURN_MISSED', 2), ('FILTERED', 'SEAT_CONFLICT', 3), ('FILTERED', 'LIMIT_REJECTED', 4), ('FILTERED', 'PAYMENT_FAILED', 5), ('FILTERED', 'BOT_ORDER', 6)
    ]) as x)
)
select c.event_id as event_id, l.kind as kind, l.step as step, c.line as line,
       if(c.source_ok = 1, CAST(c.n AS Nullable(UInt64)), NULL) as n, c.source_ok as source_ok, c.seconds_sum as seconds_sum, c.seconds_n as seconds_n
from {{ ref('fct_event_count') }} as c
inner join lines as l on l.line = c.line
where {{ current_run('c') }}
