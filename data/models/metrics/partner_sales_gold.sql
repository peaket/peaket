{{ config(materialized='view') }}
-- 파트너 공연 결과(analytics §8.4, ADR-0667, F-07-17·19): R1 뒤 현재 판의 회차 한 줄. R1·R2 판이면 오픈 결과(OPEN), R3 판이면 최종 결과(FINAL)다.
-- 봇 범주·가명·규칙 수치·다른 테넌트 비교는 넣지 않는다(POL-037·040). 추가 검증에서 떨어진 사람을 뺀 것도 수로만 반영하고 뺀 수는 내지 않는다.
-- 테넌트 거르기와, 품질 검사에 걸린 판(quality_ok = 0)을 열지 않는 일은 API(ops-svc)가 한다.
-- 등급별 판매·매출은 F15(날짜별 판매)에서, 매진 시각은 F11·mtr_tier_sold_out에서, 판매 속도는 F2(온세일)에서, 원한 사람과 단계는 F16에서 온다.
-- 5건 [가정] 미만 칸은 합친다: sales_curve는 구역 안에서 하나로(merged=1), tier_pace는 다음 시간 칸과 합친다
with cur as (
    select f.event_id as event_id, f.sold_seats as sold_seats, f.sold_out_at as sold_out_at, if(f.close_stage = 'R3', 'FINAL', 'OPEN') as edition, f.built_at as closed_at, e.seat_count as seat_count
    from {{ ref('fct_event_summary') }} as f
    inner join (select event_id, seat_count from {{ ref('dim_event') }} where {{ current_run() }}) as e on e.event_id = f.event_id
    where {{ current_run('f') }} and f.close_stage in ('R1', 'R2', 'R3')
),
qa as (
    select event_id, countIf(status = 'FAIL') as failed from {{ ref('mtr_data_quality') }} group by event_id
),
flow as (
    -- 첫 단계는 원한 사람(WANTED)이다. 진입 인원을 함께 보이면 뺀 수가 드러난다
    select event_id, arraySort(x -> x.1, groupArray(tuple(indexOf(['WANTED', 'ADMITTED', 'FIRST_HOLD', 'PAYMENT_ACCEPTED', 'ISSUED'], line), line, if(source_ok = 1, CAST(n AS Nullable(UInt64)), NULL)))) as stages
    from {{ ref('fct_event_count') }} where {{ current_run() }} and line in ('WANTED', 'ADMITTED', 'FIRST_HOLD', 'PAYMENT_ACCEPTED', 'ISSUED') group by event_id
),
tier_dim as (
    select event_id, tier_id, tier_name, tier_rank, seat_count from {{ ref('dim_tier') }} where {{ current_run() }}
),
tier as (
    select event_id, tier_id,
           toUInt64(sum(sold_seats)) as sold_seats,
           toUInt64(sum(returned_seats)) as refunded_seats,
           toInt64(sum(sales_amount)) as sales_amount
    from {{ ref('fct_sales_daily') }} where {{ current_run() }} group by event_id, tier_id
),
tier_time as (
    select t.event_id as event_id, t.tier_id as tier_id,
           if(t.sold_out_minute is null, NULL, e.open_at + toIntervalMinute(assumeNotNull(t.sold_out_minute))) as sold_out_at,
           t.sold_out_minute as sold_out_minute, t.reserved_known as reserved_known
    from {{ ref('mtr_tier_sold_out') }} as t
    inner join (select event_id, open_at from {{ ref('dim_event') }} where {{ current_run() }}) as e on e.event_id = t.event_id
),
tier_agg as (
    select t.event_id as event_id,
           groupArray(tuple(t.tier_id, t.sold_seats, t.refunded_seats, t.sales_amount, tt.sold_out_at, d.tier_name, d.seat_count, d.tier_rank, tt.sold_out_minute, tt.reserved_known)) as by_tier
    from tier as t
    left join tier_time as tt on tt.event_id = t.event_id and tt.tier_id = t.tier_id
    left join tier_dim as d on d.event_id = t.event_id and d.tier_id = t.tier_id
    group by t.event_id
),
-- 판매 속도의 시간 칸: 오픈 3시간까지 10분, 하루까지 1시간, 그 뒤는 하루. minute_to는 그 칸이 끝나는 분이다
pace_cells as (
    select event_id, tier_id,
           multiIf(open_minute < 180, (intDiv(greatest(open_minute, 0), 10) + 1) * 10, open_minute < 1440, (intDiv(open_minute, 60) + 1) * 60, (intDiv(open_minute, 1440) + 1) * 1440) as minute_to,
           sum(f.sold_seats) as seats
    from {{ ref('fct_sales_minute') }} as f where {{ current_run() }} and tier_id != '' group by event_id, tier_id, minute_to having seats > 0
),
pace_cum as (
    select event_id, tier_id, minute_to, sum(seats) over (partition by event_id, tier_id order by minute_to rows between unbounded preceding and current row) as cum from pace_cells
),
pace_merged as (
    -- 앞에 보인 점보다 5석 넘게 늘었을 때만 새 점을 둔다. 끝에 남은 1~4석은 마지막 점에 합친다
    select event_id, tier_id, arraySort(x -> x.1, groupArray(tuple(toInt32(minute_to), toUInt64(cum)))) as raw,
           arrayFold((acc, x) -> if(toInt64(x.2) - toInt64(if(empty(acc), 0, acc[-1].2)) >= {{ var('small_cell_min') }}, arrayPushBack(acc, x), acc), raw, CAST([] AS Array(Tuple(Int32, UInt64)))) as kept
    from pace_cum group by event_id, tier_id
),
pace_agg as (
    select p.event_id as event_id, groupArray(tuple(p.tier_id, if(empty(p.kept), [p.raw[-1]], if(p.kept[-1].2 = p.raw[-1].2, p.kept, arrayPushBack(arrayPopBack(p.kept), p.raw[-1]))))) as tier_pace
    from pace_merged as p group by p.event_id
),
curve_cells as (
    select event_id, section_id,
           toInt32(intDiv(open_minute, 10) * 10) as minute_from,
           toInt32(intDiv(open_minute, 10) * 10 + 9) as minute_to,
           toUInt64(sum(f.sold_seats)) as seats
    from {{ ref('fct_sales_minute') }} as f where {{ current_run() }} and section_id != ''
    group by event_id, section_id, minute_from, minute_to
),
curve_positive as (
    select event_id, section_id, minute_from, minute_to, seats as sold_seats from curve_cells where curve_cells.seats > 0
),
curve as (
    -- 판매 5건 [가정] 미만 칸은 구역 안에서 하나로 합친다(merged=1). 큰 칸은 그대로 둔다(analytics §8.4)
    select event_id, section_id, minute_from, minute_to, sold_seats, toUInt8(0) as merged
    from curve_positive where curve_positive.sold_seats >= {{ var('small_cell_min') }}
    union all
    select event_id, section_id, toInt32(min(minute_from)) as minute_from, toInt32(max(minute_to)) as minute_to,
           toUInt64(sum(curve_positive.sold_seats)) as sold_seats, toUInt8(1) as merged
    from curve_positive where curve_positive.sold_seats < {{ var('small_cell_min') }} group by event_id, section_id
),
curve_agg as (
    select event_id, groupArray(tuple(section_id, minute_from, minute_to, sold_seats, merged)) as sales_curve
    from curve group by event_id
),
ref as (
    select event_id, toUInt64(sum(refunds)) as refunds, toInt64(sum(refund_amount)) as refund_amount
    from {{ ref('fct_refund_daily') }} where {{ current_run() }} group by event_id
)
select c.event_id as event_id, c.sold_seats as sold_seats, c.sold_out_at as sold_out_at,
       ta.by_tier as by_tier,
       ca.sales_curve as sales_curve,
       tuple(ifNull(r.refunds, 0), ifNull(r.refund_amount, 0)) as refunds,
       CAST([] AS Array(String)) as recommendations,
       c.edition as edition, c.closed_at as closed_at, toUInt8(ifNull(q.failed, 0) = 0) as quality_ok, c.seat_count as seat_count, fl.stages as stages, pa.tier_pace as tier_pace
from cur as c
left join qa as q on q.event_id = c.event_id
left join flow as fl on fl.event_id = c.event_id
left join pace_agg as pa on pa.event_id = c.event_id
left join tier_agg as ta on ta.event_id = c.event_id
left join curve_agg as ca on ca.event_id = c.event_id
left join ref as r on r.event_id = c.event_id
