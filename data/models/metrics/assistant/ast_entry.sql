{{ config(materialized='view', sql_security='definer', definer='an_assistant_owner') }}
-- 회차 × 입장 구역 × 10분(analytics §8.6.3). 이상 표시는 사람에 대한 판단이라 1~4건인 줄은 값을 비운다
select ev.event_id as event_id, ev.event_label as event_label, {{ named('ev.close_stage', assistant_words('close_stage')) }} as close_stage,
       if(f.gate_zone = '', '모름', f.gate_zone) as gate_name, toTimeZone(f.slot_10min, 'Asia/Seoul') as slot_at,
       f.entries as entries, f.rejects as rejects, {{ hide_small('f.flags') }} as flags
from ({{ assistant_events() }}) as ev
inner join (select * from {{ ref('fct_entry_10min') }} where {{ current_run() }}) as f on f.event_id = ev.event_id
