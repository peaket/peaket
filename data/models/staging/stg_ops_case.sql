-- CS 건(analytics §3.2 brz_ops_case, ADR-0703). 회차를 아는 건만 실린다. 건이 닫히면 다시 실리므로 가장 늦게 실린 줄만 고른다
select event_id, case_id, kind, status, reason_code, opened_at, due_at, closed_at, outcome,
       loaded_at as source_loaded_at
from {{ source('bronze', 'brz_ops_case') }}
where {{ event_filter() }}
order by loaded_at desc
limit 1 by event_id, case_id
