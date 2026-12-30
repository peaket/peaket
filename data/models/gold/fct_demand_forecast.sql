{{ config(order_by='(event_id, run_id)', partition_by='toYYYYMM(open_date)', ttl='open_date + INTERVAL 2 YEAR') }}
-- R2 동결(analytics §4.3, F-04-6): 브론즈·실버는 90일 뒤 지워지므로 R2 판이 있으면 그 판의 행을 옮겨 2년 지킨다(macros/close.sql)
{% set body %}
-- 수요 예측 사실(ADR-0078 결정 1 '사후 대조', ADR-0416 결정 4): 회차 × 판. T-30분 예측이 있는 회차만.
-- T-30분 예측은 ops-svc T_MINUS_30 줄(오픈 30분 전 구독 수·예상 진입 중앙·상단, 회차당 한 줄. 두 번 실렸으면 가장 늦은 계산).
-- 실제 진입 인원은 지표 1의 정의대로 대기 기록(QueueEntryRecord, OPS-190·ADR-0398)의 사람 가명(person_ref) 중복을 뺀 수다.
-- 개인 단위 행은 없다(가명은 세기만 하고 싣지 않는다)
with o as ({{ open_of() }}),
f as (
    select event_id, argMax(subscriptions, computed_at) as subs, argMax(expected_median, computed_at) as exp_median,
           argMax(expected_upper, computed_at) as exp_upper, max(computed_at) as t30_at
    from {{ ref('stg_ops_forecast') }} where {{ event_filter() }} and basis = 'T_MINUS_30' group by event_id
),
q as (
    select event_id, uniqExact(person_ref) as people from {{ ref('slv_queue_entry') }} where {{ event_filter() }} and person_ref != '' group by event_id
)
select f.event_id as event_id,
       o.ev_open_at as open_at,
       f.t30_at as forecast_at,
       toUInt64(f.subs) as subscribers_30m,
       toUInt64(f.exp_median) as forecast_median,
       toUInt64(f.exp_upper) as forecast_upper,
       toUInt64(q.people) as entrants,
       if(o.event_id = '', {{ kst_date('f.t30_at') }}, o.open_day) as open_date,
       {{ gold_cols() }}
from f
left join q on q.event_id = f.event_id
left join o on o.event_id = f.event_id
{% endset %}
{{ onsale_or(body) }}
