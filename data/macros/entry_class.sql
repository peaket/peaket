{# 봇 판정과 구매를 잇는다(analytics §8.2, ADR-0666, F-04-25). 한 회차 안의 가명으로만 잇는다:
   판정의 queue_entry_ref → 대기 기록 → admission_ref → 구매 세션 → 주문 #}

{# 판정마다 그 대상인 대기 기록. 대기 중 재평가(REASSESS)는 대기 번호 없이 사람 가명만 실으므로 그 사람의 대기 기록으로 잇는다 #}
{% macro entry_verdict_rows() -%}
select event_id, queue_entry_ref, category, verdict_source, occurred_at
from {{ ref('slv_trust_label') }} where {{ event_filter() }} and queue_entry_ref != ''
union all
select t.event_id as event_id, q.queue_entry_ref as queue_entry_ref, t.category as category, t.verdict_source as verdict_source, t.occurred_at as occurred_at
from (select * from {{ ref('slv_trust_label') }} where {{ event_filter() }} and queue_entry_ref = '' and person_ref != '') as t
inner join (select distinct event_id, person_ref, queue_entry_ref from {{ ref('slv_queue_entry') }} where {{ event_filter() }} and person_ref != '') as q
    on q.event_id = t.event_id and q.person_ref = t.person_ref
{%- endmacro %}

{# 대기 기록마다 마지막 판정 하나. 사람이 확인한 라벨이 가장 세고, 다음이 허니팟, 나머지는 가장 늦은 판정이다 #}
{% macro entry_class_rows() -%}
select event_id, queue_entry_ref,
       multiIf(countIf(category in ('LABELED_BOT', 'LABELED_HUMAN')) > 0, argMaxIf(category, occurred_at, category in ('LABELED_BOT', 'LABELED_HUMAN')),
               countIf(category = 'HONEYPOT') > 0, 'HONEYPOT',
               argMax(category, occurred_at)) as bot_class
from ({{ entry_verdict_rows() }}) group by event_id, queue_entry_ref
{%- endmacro %}

{# 봇으로 판정된 범주(지표 13) #}
{% macro is_bot(col) -%}{{ col }} in ('LABELED_BOT', 'HONEYPOT', 'BLOCKED'){%- endmacro %}
