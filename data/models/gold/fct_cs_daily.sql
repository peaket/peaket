{{ config(order_by='(event_id, run_id, day)', partition_by='toYYYYMM(open_date)', ttl='open_date + INTERVAL 2 YEAR') }}
-- F13 CS(날짜별, analytics §5.2): 날짜(접수한 날) × 회차 × 유형 × 결과. 원천은 brz_ops_case(ADR-0703)이고 회차를 아는 건만 들어온다.
-- 이의 제기는 사람에 대한 판단이라 5건 [가정] 미만인 칸의 결과를 '기타'로 합친다. 회차 합계의 인용 수는 fct_event_count에 있다
{% set body %}
with o as ({{ open_of() }}),
c as (
    select event_id, {{ kst_date('opened_at') }} as day, kind, if(status = 'RESOLVED', outcome, 'OPEN') as raw_outcome,
           toUInt64(count()) as cases, toInt64(sumIf(dateDiff('second', opened_at, assumeNotNull(closed_at)), closed_at is not null)) as handle_sec
    from {{ ref('stg_ops_case') }} where {{ event_filter() }}
    group by event_id, day, kind, raw_outcome
)
select c.event_id as event_id, c.day as day, c.kind as kind, {{ small_cell('c.raw_outcome', 'c.cases') }} as outcome, sum(c.cases) as cases, sum(c.handle_sec) as handle_sec,
       any(if(o.event_id = '', c.day, o.open_day)) as open_date,
       {{ gold_cols() }}
from c left join o on o.event_id = c.event_id
group by event_id, day, kind, outcome
{% endset %}
{{ with_carry(body, 'day') }}
