{{ config(materialized='view', sql_security='definer', definer='an_assistant_owner') }}
-- 회차 × 한국 날짜 × 등급 × 환불 경로(analytics §8.6.3)
select ev.event_id as event_id, ev.event_label as event_label, {{ named('ev.close_stage', assistant_words('close_stage')) }} as close_stage,
       f.day as day, if(t.tier_name = '', '모름', t.tier_name) as tier_name, {{ named('f.route', assistant_words('refund_route')) }} as route_name,
       f.refunds as refund_count, f.refund_amount as refund_amount
from ({{ assistant_events() }}) as ev
inner join (select event_id, day, tier_id, route, refunds, refund_amount from {{ ref('fct_refund_daily') }} where {{ current_run() }}) as f on f.event_id = ev.event_id
left join ({{ assistant_tiers() }}) as t on t.event_id = f.event_id and t.tier_id = f.tier_id
