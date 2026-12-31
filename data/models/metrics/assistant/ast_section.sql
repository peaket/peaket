{{ config(materialized='view', sql_security='definer', definer='an_assistant_owner') }}
-- 회차 × 구역(analytics §8.6.3). 원천 F2는 오픈 7일 뒤 마감(R2)에서 얼리므로 그 뒤의 판매는 들지 않는다
select ev.event_id as event_id, ev.event_label as event_label, {{ named('ev.close_stage', assistant_words('close_stage')) }} as close_stage,
       x.section_name as section_name, x.seat_count as seat_count,
       toUInt64(ifNull(f.sold_seats, 0)) as sold_seats, toUInt64(ifNull(f.returned_seats, 0)) as returned_seats
from ({{ assistant_events() }}) as ev
inner join ({{ assistant_sections() }}) as x on x.event_id = ev.event_id
left join (
    select event_id, section_id, sum(sold_seats) as sold_seats, sum(released_seats) - sum(expired_seats) as returned_seats
    from {{ ref('fct_sales_minute') }} where {{ current_run() }} group by event_id, section_id
) as f on f.event_id = x.event_id and f.section_id = x.section_id
