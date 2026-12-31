{{ config(materialized='view', sql_security='definer', definer='an_assistant_owner') }}
-- 회차 × 한국 날짜 × 등급(analytics §8.6.3). 판매 금액은 지표 26과 같이 입금 되돌림을 뺀 금액이다. 주문 수는 두지 않는다
select ev.event_id as event_id, ev.event_label as event_label, {{ named('ev.close_stage', assistant_words('close_stage')) }} as close_stage,
       f.day as day, if(t.tier_name = '', '모름', t.tier_name) as tier_name,
       f.sold_seats as sold_seats, f.net_seats as net_seats, f.sales_amount as sales_amount
from ({{ assistant_events() }}) as ev
inner join (
    select event_id, day, tier_id, sum(d.sold_seats) as sold_seats,
           sum(toInt64(d.sold_seats) - toInt64(d.reversed_seats) - toInt64(d.returned_seats)) as net_seats,
           sum(d.sales_amount) - sum(d.reversed_amount) as sales_amount
    from {{ ref('fct_sales_daily') }} as d where {{ current_run('d') }} group by event_id, day, tier_id
) as f on f.event_id = ev.event_id
left join ({{ assistant_tiers() }}) as t on t.event_id = f.event_id and t.tier_id = f.tier_id
