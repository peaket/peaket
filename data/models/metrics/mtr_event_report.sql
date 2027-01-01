{{ config(materialized='view') }}
-- 공연 리포트 데이터(analytics §8.2, F-04-7): 현재 판의 회차 한 줄에 지표 카드·결정 규칙 판정·데이터 품질을 묶는다.
-- ops-svc 리포트 생성기가 이 뷰와 F11만 읽어 JSON·Markdown을 만든다(자기 쿼리로 지표를 다시 계산하지 않는다).
-- metrics: (지표, 차원, 값, 분자, 분모, 표본, 기준선 중앙값, 기준선 1사분위, 기준선 3사분위, 확정 여부, 기준선 회차 수, 기준선 최솟값, 기준선 최댓값)
-- rule_checks: (규칙, TRIGGERED|NOT_TRIGGERED|DEFERRED, 보류 사유, 결정 기록 ID, 경계 여부, 지표, 차원, 값, 걸리는 기준 글, 95% 구간 아래, 95% 구간 위)
-- stage_flow: (종류, 줄, 차례, 수, 원천 여부, 걸린 초의 합, 그 사람 수), minute_flow: (분, 진입, 입장, 결제 승인, 추가 검증, 추가 검증을 가렸는지)
-- sales_curve: (등급, 이름, 순위, 좌석 수, 매진 분, [(분, 누적 판매 좌석)], 유보석을 아는지)로 오픈 60분까지만, contention: (등급, 이름, 순위, 시작 분, 시도, 경합 패배)
-- fraud: 부정 예매 조치 집계 여섯(집계가 없으면 NULL), diffs: 실시간·정산서와의 차이 넷, bot: (줄, 수, 원천 여부), quality_warnings: 판정을 막지 않는 경고 글(F-04-25, ADR-0703)
-- 칸은 뒤에만 더한다: ops-svc는 자리로 읽고, 뒤 칸이 없는 옛 판도 읽는다. 경계(BORDER)는 걸림으로 세지 않아 NOT_TRIGGERED이고 다섯째 칸으로 가린다(analytics §6.4)
with ev as (
    select event_id, run_id, close_stage, built_at as as_of,
           tuple(fraud_case_count, fraud_appeal_requested_accounts, fraud_appeal_accepted_accounts, fraud_objection_accepted_accounts, fraud_actioned_accounts, fraud_actioned_tickets) as fraud
    from {{ ref('fct_event_summary') }} where {{ current_run() }}
),
metrics_agg as (
    select m.event_id as event_id,
           groupArray(tuple(m.metric, m.dim, m.value, m.numerator, m.denominator, m.sample,
                            b.baseline_median, b.baseline_q1, b.baseline_q3, toUInt8(m.close_stage != 'R0'),
                            ifNull(b.baseline_n, 0), b.baseline_min, b.baseline_max)) as metrics
    from {{ ref('mtr_event_metric') }} as m
    left join {{ ref('mtr_baseline_band') }} as b on b.event_id = m.event_id and b.metric = m.metric and b.dim = m.dim
    group by m.event_id
),
rules_agg as (
    select event_id,
           groupArray(tuple(rule_id, multiIf(verdict = 'HIT', 'TRIGGERED', verdict = 'HOLD', 'DEFERRED', 'NOT_TRIGGERED'),
                            hold_reason, decision_record_id, toUInt8(verdict = 'BORDER'), metric, dim, value, threshold_text, ci_low, ci_high)) as rule_checks
    from {{ ref('mtr_rule_check') }} group by event_id
),
qa as (
    select event_id, countIf(status = 'FAIL') as failed, count() as checks, groupUniqArrayArray(affects) as failed_metrics,
           anyIf(detail, check_name = 'coverage' and status = 'FAIL') as coverage_detail,
           groupArrayIf(tuple(check_name, detail), status = 'WARN') as warnings
    from {{ ref('mtr_data_quality') }} group by event_id
),
stage_agg as (
    select event_id, arraySort(x -> (x.1 = 'FILTERED', x.3), groupArray(tuple(kind, line, step, n, source_ok, seconds_sum, seconds_n))) as stage_flow
    from {{ ref('mtr_stage_flow') }} group by event_id
),
minute_agg as (
    select event_id, arraySort(x -> x.1, groupArray(tuple(open_minute, entries, admissions, approved, challenged, challenged_hidden))) as minute_flow
    from {{ ref('mtr_minute_flow') }} group by event_id
),
tier_curve as (
    select event_id, tier_id, arraySort(x -> x.1, groupArray(tuple(open_minute, cum_sold_seats))) as points
    from {{ ref('mtr_sales_curve') }} where open_minute <= 60 group by event_id, tier_id
),
curve_agg as (
    select t.event_id as event_id, arraySort(x -> x.3, groupArray(tuple(t.tier_id, t.tier_name, t.tier_rank, t.seat_count, so.sold_out_minute, c.points, so.reserved_known))) as sales_curve
    from (select event_id, tier_id, tier_name, tier_rank, seat_count from {{ ref('dim_tier') }} where {{ current_run() }}) as t
    left join {{ ref('mtr_tier_sold_out') }} as so on so.event_id = t.event_id and so.tier_id = t.tier_id
    left join tier_curve as c on c.event_id = t.event_id and c.tier_id = t.tier_id
    group by event_id
),
contention_agg as (
    select event_id, arraySort(x -> (x.3, x.4), groupArray(tuple(tier_id, tier_name, tier_rank, minute_from, attempts, conflicts))) as contention
    from {{ ref('mtr_hold_contention') }} group by event_id
),
bot_agg as (
    select event_id, groupArray(tuple(line, n, source_ok)) as bot
    from {{ ref('fct_event_count') }}
    where {{ current_run() }} and line in ('SESSION', 'SESSION_UNLINKED', 'BOT_SAMPLED', 'POST_LABEL_BOT', 'POST_LABEL_HUMAN', 'SHADOW_COMPARED', 'SHADOW_DISAGREED', 'APPEAL_OPENED', 'APPEAL_DECIDED', 'APPEAL_UPHELD')
    group by event_id
),
diff as (
    select event_id, tuple(seats, sales_won, funnel_ratio, settlement_won) as diffs from {{ ref('close_reconciliation') }} where {{ current_run() }}
)
select ev.event_id as event_id, ev.close_stage as stage, ev.as_of as generated_at,
       ma.metrics as metrics,
       ra.rule_checks as rule_checks,
       toUInt8(ifNull(qa.failed, 0) = 0) as quality_coverage_ok,
       ifNull(qa.failed_metrics, CAST([] AS Array(String))) as quality_failed_metrics,
       toUInt64(ifNull(qa.checks, 0)) as quality_checks,
       ifNull(qa.coverage_detail, '') as quality_coverage_detail,
       sa.stage_flow as stage_flow, mi.minute_flow as minute_flow, cu.sales_curve as sales_curve, co.contention as contention,
       ev.fraud as fraud, df.diffs as diffs, bo.bot as bot, qa.warnings as quality_warnings
from ev
left join metrics_agg as ma on ma.event_id = ev.event_id
left join rules_agg as ra on ra.event_id = ev.event_id
left join qa on qa.event_id = ev.event_id
left join stage_agg as sa on sa.event_id = ev.event_id
left join minute_agg as mi on mi.event_id = ev.event_id
left join curve_agg as cu on cu.event_id = ev.event_id
left join contention_agg as co on co.event_id = ev.event_id
left join bot_agg as bo on bo.event_id = ev.event_id
left join diff as df on df.event_id = ev.event_id
