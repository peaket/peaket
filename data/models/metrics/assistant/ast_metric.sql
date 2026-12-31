{{ config(materialized='view', sql_security='definer', definer='an_assistant_owner') }}
-- 회차 × 지표 × 나눔(analytics §8.6.3). 지표 이름과 단위는 지표 사전(metrics.yml)에서 온다.
-- 사람에 대한 판단의 비율은 분자나 분모가 1~4면 값까지 비운다. 비율과 분모만 알아도 분자를 셈할 수 있다
{%- set metrics = graph.nodes['model.analytics.metric_value'].config.meta.metrics if execute else [] %}
{%- set codes = metrics | map(attribute='name') | list %}
{%- set labels = metrics | map(attribute='label') | list %}
{%- set units = metrics | map(attribute='unit') | list %}
{%- set judged = "('bot_traffic_rate', 'bot_order_share_low', 'appeal_upheld_rate', 'fraud_appeal_acceptance_rate')" %}
{%- set few = "(m.metric in " ~ judged ~ " and (ifNull(m.numerator, 0) between 1 and " ~ (var('small_cell_min') - 1) ~ " or ifNull(m.denominator, 0) between 1 and " ~ (var('small_cell_min') - 1) ~ "))" %}
select ev.event_id as event_id, ev.event_label as event_label, {{ named('ev.close_stage', assistant_words('close_stage')) }} as close_stage,
       m.metric as metric, transform(m.metric, ['{{ codes | join("', '") }}'], ['{{ labels | join("', '") }}'], m.metric) as metric_name,
       {{ named('m.dim', assistant_words('metric_dim')) }} as breakdown_name,
       transform(m.metric, ['{{ codes | join("', '") }}'], ['{{ units | join("', '") }}'], 'NONE') as unit,
       if(m.source_ok = 0 or {{ few }}, NULL, m.value) as value,
       if(m.source_ok = 0 or {{ few }}, NULL, m.numerator) as numerator,
       if(m.source_ok = 0 or {{ few }}, NULL, m.denominator) as denominator,
       if(m.source_ok = 0 or {{ few }}, NULL, CAST(m.sample AS Nullable(UInt64))) as sample,
       m.source_ok as source_ok,
       {{ named("if(b.baseline_shape = '', 'NONE', b.baseline_shape)", assistant_words('baseline')) }} as baseline_shape,
       b.baseline_n as baseline_events, b.baseline_median as baseline_median, b.baseline_min as baseline_min, b.baseline_max as baseline_max
from ({{ assistant_events() }}) as ev
inner join {{ ref('mtr_event_metric') }} as m on m.event_id = ev.event_id
left join {{ ref('mtr_baseline_band') }} as b on b.event_id = m.event_id and b.metric = m.metric and b.dim = m.dim
