-- 판매 시작 시간대의 단계별 요청·실패·목표(analytics §3.2 brz_slo_snapshot, ADR-0726). 같은 회차·단계는 가장 늦게 실린 줄 하나만 고른다
select event_id, journey, window_from, window_to, requests, errors, target,
       loaded_at as source_loaded_at
from {{ source('bronze', 'brz_slo_snapshot') }}
where {{ event_filter() }}
order by loaded_at desc
limit 1 by event_id, journey
