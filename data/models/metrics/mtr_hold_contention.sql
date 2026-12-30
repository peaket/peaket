{{ config(materialized='view') }}
-- 좌석 경합(analytics §8.2 5, F-04-25): 현재 판의 회차 × 등급 × 오픈 뒤 10분 칸의 좌석 잡기 시도와 경합에 진 수. 원천은 F4.
-- 오픈 60분 뒤는 60 한 칸으로 모은다. 자동 배정에서 등급을 정하지 못한 시도는 등급이 빈 글이다
select h.event_id as event_id, h.tier_id as tier_id, any(t.tier_name) as tier_name, any(t.tier_rank) as tier_rank,
       toInt32(least(greatest(intDiv(h.open_minute, 10) * 10, 0), 60)) as minute_from,
       sum(h.attempts) as attempts, sumIf(h.attempts, h.result = 'CONFLICT') as conflicts
from {{ ref('fct_hold_attempt') }} as h
left join (select event_id, tier_id, tier_name, tier_rank from {{ ref('dim_tier') }} where {{ current_run() }}) as t on t.event_id = h.event_id and t.tier_id = h.tier_id
where {{ current_run('h') }}
group by event_id, tier_id, minute_from
