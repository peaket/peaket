{{ config(materialized='view', sql_security='definer', definer='an_assistant_owner') }}
-- 회차 × 단계 여섯(analytics §8.6.3). 셀 수 없는 단계는 0이 아니라 값이 없다
select ev.event_id as event_id, ev.event_label as event_label, {{ named('ev.close_stage', assistant_words('close_stage')) }} as close_stage,
       s.step as stage_order, {{ named('s.line', assistant_words('stage')) }} as stage_name, s.n as people,
       if(b.n > 0, s.n / b.n, NULL) as ratio_to_previous, s.source_ok as source_ok
from ({{ assistant_events() }}) as ev
inner join (select * from {{ ref('mtr_stage_flow') }} where kind = 'STAGE') as s on s.event_id = ev.event_id
left join (select event_id, step + 1 as next_step, n from {{ ref('mtr_stage_flow') }} where kind = 'STAGE') as b on b.event_id = s.event_id and b.next_step = s.step
