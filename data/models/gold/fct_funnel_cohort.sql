{{ config(order_by='(event_id, run_id, cohort_minute, assignment, bot_class)', partition_by='toYYYYMM(open_date)', ttl='open_date + INTERVAL 2 YEAR') }}
-- R2 동결(analytics §4.3, F-04-6): 마감 실행기가 onsale_run(R2 판)을 넘기면 다시 세지 않고 그 판의 행을 옮긴다(macros/close.sql)
{% set body %}
-- F3 퍼널 코호트(analytics §5.2): 회차 × 입장 분(구매 세션 시작) × 배정 방식 × 봇 범주. 단계 도달 수와 단계 사이 소요 시간 합.
-- 사람에 대한 판단이 차원이라 세션 5 [가정] 미만인 봇 범주 칸은 '기타'로 합친다. 판정과 이어지지 않은 '모름'은 판단이 아니라 합치지 않는다
with o as ({{ open_of() }}),
s as (
    -- 정렬 키 칸(cohort_minute)은 Nullable이면 안 된다: 시작 사건을 못 받은 세션은 끝난 시각, 그것도 없으면 적재 시각으로 묶는다(slv_purchase_session open_date와 같은 차례)
    select s.*, {{ open_minute('ifNull(s.started_at, ifNull(s.ended_at, s.source_loaded_at))', or_event_time('o.ev_open_at', 'ifNull(s.started_at, ifNull(s.ended_at, s.source_loaded_at))')) }} as cohort_minute,
           if(o.event_id = '', {{ kst_date('ifNull(s.started_at, ifNull(s.ended_at, s.source_loaded_at))') }}, o.open_day) as od
    from {{ ref('slv_purchase_session') }} as s left join o on o.event_id = s.event_id
    -- 시각 순서가 어긋난 세션은 격리한다(analytics §7, F-04-5). 그 수는 quality_check의 time_order 줄에 남는다
    where {{ event_filter('s.event_id') }} and {{ time_order_ok('s') }}
),
labeled as (
    select *, if(bot_class = 'UNKNOWN', 'UNKNOWN', {{ small_cell('bot_class', 'count() over (partition by event_id, cohort_minute, assignment, bot_class)') }}) as class_cell from s
)
select event_id, cohort_minute, ifNull(assignment, '') as assignment, class_cell as bot_class,
       toUInt64(count()) as admitted,
       -- 첫 시도가 아니라 한 번이라도 잡은 세션을 센다(관제 실시간 표의 firstHeldInSession과 같은 뜻)
       toUInt64(countIf(toYear(first_hold_at) >= 2000)) as first_hold,
       toUInt64(countIf(toYear(payment_accepted_at) >= 2000)) as payment_accepted,
       toUInt64(countIf(toYear(approved_at) >= 2000)) as approved,
       toUInt64(countIf(toYear(confirmed_at) >= 2000)) as issued,
       toInt64(sumIf(dateDiff('second', started_at, first_hold_at), toYear(first_hold_at) >= 2000)) as admit_to_hold_sec,
       toInt64(sumIf(dateDiff('second', first_hold_at, approved_at), toYear(approved_at) >= 2000 and toYear(first_hold_at) >= 2000)) as hold_to_approve_sec,
       any(od) as open_date,
       {{ gold_cols() }}
from labeled
group by event_id, cohort_minute, assignment, class_cell
{% endset %}
{{ onsale_or(body) }}
