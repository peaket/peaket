{{ config(materialized='view', sql_security='definer', definer='an_assistant_owner') }}
-- 회차 × 오픈 뒤 분의 흐름(analytics §8.6.3). 추가 검증은 사람에 대한 판단이라 1~4건인 줄은 값을 비운다
select ev.event_id as event_id, ev.event_label as event_label, {{ named('ev.close_stage', assistant_words('close_stage')) }} as close_stage,
       f.open_minute as open_minute, {{ minute_width('f.open_minute') }} as minute_width,
       f.entries as entries, f.admissions as admissions, f.turns as turns, f.no_confirms as missed_turns,
       {{ hide_small('f.challenged') }} as challenged,
       f.payments_accepted as payments_accepted, f.payments_approved as payments_approved, f.payments_failed as payments_failed, f.tickets_issued as tickets_issued
from ({{ assistant_events() }}) as ev
inner join (select * from {{ ref('fct_onsale_minute') }} where {{ current_run() }}) as f on f.event_id = ev.event_id
