{{ config(materialized='view', sql_security='definer', definer='an_assistant_owner') }}
-- 회차 × 오픈 뒤 분 × 등급 × 구역(analytics §8.6.3). 주문 수는 두지 않는다: 두 등급을 함께 산 주문이 두 번 세어진다
select ev.event_id as event_id, ev.event_label as event_label, {{ named('ev.close_stage', assistant_words('close_stage')) }} as close_stage,
       f.open_minute as open_minute, {{ minute_width('f.open_minute') }} as minute_width,
       if(t.tier_name = '', '모름', t.tier_name) as tier_name, if(x.section_name = '', '모름', x.section_name) as section_name,
       f.sold_seats as sold_seats, f.sales_amount as sales_amount, f.held_seats as held_seats, f.expired_seats as expired_seats
from ({{ assistant_events() }}) as ev
inner join (
    select event_id, open_minute, tier_id, section_id, sum(sold_seats) as sold_seats, sum(sales_amount) as sales_amount,
           sum(held_seats) as held_seats, sum(expired_seats) as expired_seats
    from {{ ref('fct_sales_minute') }} where {{ current_run() }} group by event_id, open_minute, tier_id, section_id
) as f on f.event_id = ev.event_id
left join ({{ assistant_tiers() }}) as t on t.event_id = f.event_id and t.tier_id = f.tier_id
left join ({{ assistant_sections() }}) as x on x.event_id = f.event_id and x.section_id = f.section_id
