{{ config(materialized='view') }}
-- 공연 리포트 데이터(analytics §8.2, F-04-7): 현재 판의 회차 한 줄에 지표 카드·결정 규칙 판정·데이터 품질을 묶는다.
-- ops-svc 리포트 생성기가 이 뷰와 F11만 읽어 JSON·Markdown을 만든다(자기 쿼리로 지표를 다시 계산하지 않는다).
-- metrics: (지표, 차원, 값, 분자, 분모, 표본, 기준선 중앙값, 기준선 1사분위, 기준선 3사분위, 확정 여부, 기준선 회차 수, 기준선 최솟값, 기준선 최댓값)
-- rule_checks: (규칙, TRIGGERED|NOT_TRIGGERED|DEFERRED, 보류 사유, 결정 기록 ID, 경계 여부, 지표, 차원, 값, 걸리는 기준 글, 95% 구간 아래, 95% 구간 위)
-- 칸은 뒤에만 더한다: ops-svc는 자리로 읽고, 뒤 칸이 없는 옛 판도 읽는다. 경계(BORDER)는 걸림으로 세지 않아 NOT_TRIGGERED이고 다섯째 칸으로 가린다(analytics §6.4)
with ev as (
    select event_id, run_id, close_stage, built_at as as_of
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
           anyIf(detail, check_name = 'coverage' and status = 'FAIL') as coverage_detail
    from {{ ref('mtr_data_quality') }} group by event_id
)
select ev.event_id as event_id, ev.close_stage as stage, ev.as_of as generated_at,
       ma.metrics as metrics,
       ra.rule_checks as rule_checks,
       toUInt8(ifNull(qa.failed, 0) = 0) as quality_coverage_ok,
       ifNull(qa.failed_metrics, CAST([] AS Array(String))) as quality_failed_metrics,
       toUInt64(ifNull(qa.checks, 0)) as quality_checks,
       ifNull(qa.coverage_detail, '') as quality_coverage_detail
from ev
left join metrics_agg as ma on ma.event_id = ev.event_id
left join rules_agg as ra on ra.event_id = ev.event_id
left join qa on qa.event_id = ev.event_id
