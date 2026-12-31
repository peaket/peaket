{{ config(materialized='view', sql_security='definer', definer='an_assistant_owner') }}
-- 회차 한 줄(analytics §8.6.3). 시각은 모두 한국 시각이다
select ev.event_id as event_id, ev.event_label as event_label, {{ named('ev.close_stage', assistant_words('close_stage')) }} as close_stage,
       e.production_name as production_name, e.genre as genre, e.venue_name as venue_name,
       toTimeZone(e.open_at, 'Asia/Seoul') as open_at, toTimeZone(e.starts_at, 'Asia/Seoul') as starts_at,
       transform(toDayOfWeek(e.starts_at, 0, 'Asia/Seoul'), [1, 2, 3, 4, 5, 6, 7], ['월요일', '화요일', '수요일', '목요일', '금요일', '토요일', '일요일'], '') as show_weekday,
       e.seat_count as seat_count, {{ named('e.size_grade', assistant_words('size')) }} as size_name,
       {{ named("JSONExtractString(e.sale_policy, 'seatAssignment')", assistant_words('assignment')) }} as assignment_name,
       nullIf(JSONExtractUInt(e.sale_policy, 'perPersonLimit'), 0) as per_person_limit,
       toTimeZone(s.sold_out_at, 'Asia/Seoul') as sold_out_at,
       toTimeZone(s.built_at, 'Asia/Seoul') as as_of
from ({{ assistant_events() }}) as ev
inner join (select * from {{ ref('dim_event') }} where {{ current_run() }}) as e on e.event_id = ev.event_id
inner join (select event_id, sold_out_at, built_at from {{ ref('fct_event_summary') }} where {{ current_run() }}) as s on s.event_id = ev.event_id
