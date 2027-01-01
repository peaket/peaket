{{ config(order_by='(event_id, run_id, tier_id, open_minute)', partition_by='toYYYYMM(open_date)', ttl='open_date + INTERVAL 2 YEAR') }}
-- R2 동결(analytics §4.3): 판매(F2)와 같은 때까지의 유보석이어야 견줄 수 있어, 마감 실행기가 onsale_run(R2 판)을 넘기면 함께 그 판의 행을 옮긴다(macros/close.sql)
{% set body %}
-- F17 유보석(analytics §5.2, ADR-0720): 회차 × 등급 × 오픈 기준 분. 그 분에 늘고 준 유보석 수다. 오픈 전 분은 음수다.
-- 등급이 빈 줄은 유보석 기록이 있는 회차라는 표시다. 이 줄이 없는 회차는 유보석을 모른다
with o as ({{ open_of() }})
select r.event_id as event_id, r.tier_id as tier_id,
       if(r.tier_id = '', toInt32(0), {{ open_minute('r.changed_at', or_event_time('o.ev_open_at', 'r.changed_at')) }}) as open_minute,
       toInt64(sum(r.change)) as reserved_change,
       any(if(o.event_id = '', {{ kst_date('r.changed_at') }}, o.open_day)) as open_date,
       {{ gold_cols() }}
from {{ ref('stg_ref_reserved_seat') }} as r left join o on o.event_id = r.event_id
group by event_id, tier_id, open_minute
{% endset %}
{{ onsale_or(body) }}
