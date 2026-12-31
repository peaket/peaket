{{ config(materialized='view', sql_security='definer', definer='an_assistant_owner') }}
-- 회차 × 등급(analytics §8.6.3). 지금 팔린 좌석은 판 좌석에서 입금 되돌림과 돌아온 좌석을 뺀 수다
select ev.event_id as event_id, ev.event_label as event_label, {{ named('ev.close_stage', assistant_words('close_stage')) }} as close_stage,
       t.tier_name as tier_name, t.tier_rank as price_rank, t.price as price, t.seat_count as seat_count,
       toInt64(ifNull(d.net_seats, 0)) as net_seats, so.sold_out_minute as sold_out_minute
from ({{ assistant_events() }}) as ev
inner join ({{ assistant_tiers() }}) as t on t.event_id = ev.event_id
left join (
    select event_id, tier_id, sum(toInt64(sold_seats) - toInt64(reversed_seats) - toInt64(returned_seats)) as net_seats
    from {{ ref('fct_sales_daily') }} where {{ current_run() }} group by event_id, tier_id
) as d on d.event_id = t.event_id and d.tier_id = t.tier_id
left join {{ ref('mtr_tier_sold_out') }} as so on so.event_id = t.event_id and so.tier_id = t.tier_id
