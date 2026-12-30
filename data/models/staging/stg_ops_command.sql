-- 운영 명령의 사건 줄(analytics §3.2 brz_ops_command, ADR-0703). 회차의 파일이 다시 실리면 명령·차례마다 가장 늦게 실린 줄만 고른다
select event_id, command_id, seq, command_kind, type, actor_role, reason_code, occurred_at, result, dry_run,
       loaded_at as source_loaded_at
from {{ source('bronze', 'brz_ops_command') }}
where {{ event_filter() }}
order by loaded_at desc
limit 1 by event_id, command_id, seq
