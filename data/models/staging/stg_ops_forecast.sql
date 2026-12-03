-- 수요 예측 줄(analytics §3.2 brz_ops_forecast, ADR-0078 결정 1, ADR-0416). 같은 줄이 두 파일로 다시 실려도 회차·계산 시각·계기마다 한 줄
select event_id, computed_at, basis, subscriptions, ratio_median, ratio_upper, past_rounds, expected_median, expected_upper, proposed_tier,
       loaded_at as source_loaded_at
from {{ source('bronze', 'brz_ops_forecast') }}
where {{ event_filter() }}
order by loaded_at
limit 1 by event_id, computed_at, basis
