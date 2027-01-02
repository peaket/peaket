{{ config(order_by='(event_id, run_id, line, dim)', partition_by='toYYYYMM(open_date)', ttl='open_date + INTERVAL 2 YEAR') }}
-- R2 동결(analytics §4.3): 마감 실행기가 onsale_run(R2 판)을 넘기면 다시 세지 않고 그 판의 행을 옮긴다(macros/close.sql)
{% set body %}
-- F16 회차 합계 수(analytics §5.2, F-04-25, ADR-0703): 회차 × 줄. 분이나 등급으로 더해서는 나오지 않는 수(사람 수, 판정과 구매를 이은 수)를 회차에 한 번 센다.
-- 원천이 있는지(source_ok)는 바로 앞 단계의 흔적으로 가른다: 앞 단계에 사람이 있는데 이 단계의 기록이 한 줄도 없으면 원천이 없는 것이다. 앞 단계도 0이면 정말 0이다.
-- 봇 줄은 회차 전체의 합계라 작은 칸으로 보지 않는다(사람을 가려낼 다른 차원이 없다)
with o as ({{ open_of() }}),
queue as (
    select event_id, count() as entries, uniqExactIf(person_ref, person_ref != '') as people,
           countIf(toYear(admitted_at) >= 2000) as admitted, countIf(remove_reason = 'NO_CONFIRM') as turn_missed
    from {{ ref('slv_queue_entry') }} where {{ event_filter() }} group by event_id
),
entry_class as ({{ entry_class_rows() }}),
-- 추가 검증을 끝내 통과하지 못한 대기 기록. 한 번 떨어진 뒤 통과한 사람은 세지 않는다
challenge as (
    select event_id, uniqExact(queue_entry_ref) as failed from entry_class where bot_class = 'CHALLENGE_FAILED' group by event_id
),
-- 원한 사람: 진입한 사람에서, 추가 검증에 떨어지고 한 번도 입장하지 못한 사람을 뺀다(analytics §8.4)
wanted as (
    select event_id, countIf(not (failed and not admitted)) as people from (
        select q.event_id as event_id, q.person_ref as person_ref,
               countIf(c.bot_class = 'CHALLENGE_FAILED') > 0 as failed, countIf(toYear(q.admitted_at) >= 2000) > 0 as admitted
        from (select * from {{ ref('slv_queue_entry') }} where {{ event_filter() }} and person_ref != '') as q
        left join entry_class as c on c.event_id = q.event_id and c.queue_entry_ref = q.queue_entry_ref
        group by event_id, person_ref
    ) group by event_id
),
verdict as (
    select event_id, count() as verdicts,
           uniqExactIf(queue_entry_ref, category = 'LABELED_BOT' and verdict_source = 'POST_LABEL') as post_bot,
           uniqExactIf(queue_entry_ref, category = 'LABELED_HUMAN' and verdict_source = 'POST_LABEL') as post_human,
           uniqExactIf(queue_entry_ref, verdict_source = 'SAMPLE_REVIEW') as sampled
    from {{ ref('slv_trust_label') }} where {{ event_filter() }} group by event_id
),
-- 그림자 판(집행하지 않고 기록만 하는 새 판정 규칙)이 같은 요청에 적용 판과 다른 판정을 냈는가
shadow as (
    select s.event_id as event_id, uniqExact(s.queue_entry_ref) as compared,
           uniqExactIf(s.queue_entry_ref, (s.category = 'CHALLENGED') != (a.category = 'CHALLENGED')) as disagreed
    from (select * from {{ ref('stg_trust_verdict') }} where {{ event_filter() }} and shadow and paired_event_key != '' limit 1 by event_key) as s
    inner join (select event_id, toString(event_key) as event_key, category from {{ ref('slv_trust_label') }} where {{ event_filter() }}) as a on a.event_id = s.event_id and a.event_key = s.paired_event_key
    group by event_id
),
sess as (
    select event_id, count() as sessions,
           countIf(toYear(first_hold_at) >= 2000) as held,
           countIf(toYear(payment_accepted_at) >= 2000) as accepted,
           countIf(toYear(approved_at) >= 2000) as approved,
           countIf(toYear(confirmed_at) >= 2000) as issued,
           countIf(toYear(approved_at) >= 2000 and {{ is_bot('bot_class') }}) as bot_orders,
           countIf(bot_class = 'UNKNOWN') as unlinked,
           sumIf(dateDiff('second', started_at, first_hold_at), toYear(first_hold_at) >= 2000 and toYear(started_at) >= 2000) as hold_sec,
           countIf(toYear(first_hold_at) >= 2000 and toYear(started_at) >= 2000) as hold_n,
           sumIf(dateDiff('second', first_hold_at, approved_at), toYear(approved_at) >= 2000 and toYear(first_hold_at) >= 2000) as approve_sec,
           countIf(toYear(approved_at) >= 2000 and toYear(first_hold_at) >= 2000) as approve_n
    from {{ ref('slv_purchase_session') }} where {{ event_filter() }} and {{ time_order_ok() }} group by event_id
),
hold as (
    select event_id, count() as attempts, countIf(result = 'CONFLICT') as conflict, countIf(result = 'LIMIT') as over_limit
    from {{ ref('slv_hold_attempt') }} where {{ event_filter() }} group by event_id
),
seat as (
    select event_id, countIf(type = 'HELD') as held_seats from {{ ref('slv_seat_change') }} where {{ event_filter() }} group by event_id
),
ord as (
    select event_id, count() as order_events, countIf(type = 'ACCEPTED') as accepted_orders from {{ ref('slv_order') }} where {{ event_filter() }} group by event_id
),
pay as (
    select event_id, count() as payments, countIf(type = 'FAILED') as failed from {{ ref('slv_payment_attempt') }} where {{ event_filter() }} group by event_id
),
command as (
    select event_id, command_kind, uniqExact(command_id) as n from {{ ref('stg_ops_command') }} where {{ event_filter() }} and dry_run = 0 group by event_id, command_kind
),
appeal as (
    select event_id, count() as opened, countIf(outcome in ('ACCEPTED', 'REJECTED')) as decided, countIf(outcome = 'ACCEPTED') as upheld
    from {{ ref('stg_ops_case') }} where {{ event_filter() }} and kind = 'VERIFICATION_APPEAL' group by event_id
),
-- 회차를 아는 CS 건(지표 20, ADR-0726). 추가 검증 이의도 든다
cs as (
    select event_id, kind, count() as n from {{ ref('stg_ops_case') }} where {{ event_filter() }} group by event_id, kind
),
-- 판매 시작 시간대의 단계별 요청·실패·허용 실패(지표 22). 허용 실패는 소수라 백만 배로 담는다
slo as (
    select event_id, journey, requests, least(errors, requests) as errors, toUInt64(round(requests * (1 - target) * 1000000)) as allowed_micro
    from {{ ref('stg_slo_snapshot') }} where {{ event_filter() }} and requests > 0
),
-- 명령과 CS 건은 회차마다 한 번에 내보낸다(ops-record-export). 둘 가운데 하나라도 실렸으면 없는 쪽은 정말 0이고, 둘 다 없으면 내보냈는지 모른다
ops_record as (
    select event_id from command union distinct select event_id from cs
),
ev as (
    select event_id from o union distinct select event_id from queue union distinct select event_id from sess union distinct select event_id from ord
),
t as (
    select ev.event_id as event_id,
           queue.entries > 0 or sess.sessions = 0 as queue_ok,
           hold.attempts > 0 or seat.held_seats = 0 as hold_ok,
           ord.order_events > 0 or pay.payments = 0 as order_ok,
           pay.payments > 0 or ord.accepted_orders = 0 as payment_ok,
           verdict.verdicts > 0 or queue.entries = 0 as verdict_ok,
           ops_record.event_id != '' as ops_ok,
           queue.people as people, queue.admitted as admitted, queue.turn_missed as turn_missed,
           sess.sessions as sessions, sess.held as held, sess.accepted as accepted, sess.approved as approved, sess.issued as issued,
           sess.bot_orders as bot_orders, sess.unlinked as unlinked, sess.hold_sec as hold_sec, sess.hold_n as hold_n, sess.approve_sec as approve_sec, sess.approve_n as approve_n,
           hold.conflict as conflict, hold.over_limit as over_limit, pay.failed as failed,
           verdict.post_bot as post_bot, verdict.post_human as post_human, verdict.sampled as sampled, shadow.compared as compared, shadow.disagreed as disagreed,
           appeal.opened as opened, appeal.decided as decided, appeal.upheld as upheld, challenge.failed as challenge_failed, wanted.people as wanted_people
    from ev
    left join queue on queue.event_id = ev.event_id
    left join sess on sess.event_id = ev.event_id
    left join hold on hold.event_id = ev.event_id
    left join seat on seat.event_id = ev.event_id
    left join ord on ord.event_id = ev.event_id
    left join pay on pay.event_id = ev.event_id
    left join verdict on verdict.event_id = ev.event_id
    left join shadow on shadow.event_id = ev.event_id
    left join appeal on appeal.event_id = ev.event_id
    left join challenge on challenge.event_id = ev.event_id
    left join wanted on wanted.event_id = ev.event_id
    left join ops_record on ops_record.event_id = ev.event_id
)
select l.event_id as event_id, l.line as line, l.dim as dim, toUInt64(l.n) as n, toUInt8(l.source_ok) as source_ok,
       toInt64(l.seconds_sum) as seconds_sum, toUInt64(l.seconds_n) as seconds_n,
       if(o.event_id = '', {{ kst_today() }}, o.open_day) as open_date,
       {{ gold_cols() }}
from (
    select event_id, x.1 as line, '' as dim, x.2 as n, x.3 as source_ok, x.4 as seconds_sum, x.5 as seconds_n
    from t array join [
        -- 단계 여섯(analytics §8.2)
        ('ENTERED', toUInt64(t.people), queue_ok, toInt64(0), toUInt64(0)),
        ('ADMITTED', toUInt64(t.admitted), queue_ok, 0, 0),
        ('FIRST_HOLD', toUInt64(t.held), hold_ok, t.hold_sec, t.hold_n),
        ('PAYMENT_ACCEPTED', toUInt64(t.accepted), order_ok, 0, 0),
        ('APPROVED', toUInt64(t.approved), order_ok, t.approve_sec, t.approve_n),
        ('ISSUED', toUInt64(t.issued), order_ok, 0, 0),
        -- 걸러낸 까닭 여섯
        ('CHALLENGE_FAILED', toUInt64(t.challenge_failed), verdict_ok, 0, 0),
        ('TURN_MISSED', toUInt64(t.turn_missed), queue_ok, 0, 0),
        ('SEAT_CONFLICT', toUInt64(t.conflict), hold_ok, 0, 0),
        ('LIMIT_REJECTED', toUInt64(t.over_limit), hold_ok, 0, 0),
        ('PAYMENT_FAILED', toUInt64(t.failed), payment_ok, 0, 0),
        ('BOT_ORDER', toUInt64(t.bot_orders), verdict_ok and queue_ok and order_ok, 0, 0),
        -- 파트너 리포트의 원한 사람(§8.4)
        ('WANTED', toUInt64(t.wanted_people), queue_ok, 0, 0),
        -- 봇 회고(FR-049)와 데이터 품질
        ('SESSION', toUInt64(t.sessions), 1, 0, 0),
        ('SESSION_UNLINKED', toUInt64(t.unlinked), 1, 0, 0),
        ('BOT_SAMPLED', toUInt64(t.sampled), verdict_ok, 0, 0),
        ('POST_LABEL_BOT', toUInt64(t.post_bot), verdict_ok, 0, 0),
        ('POST_LABEL_HUMAN', toUInt64(t.post_human), verdict_ok, 0, 0),
        ('SHADOW_COMPARED', toUInt64(t.compared), t.compared > 0, 0, 0),
        ('SHADOW_DISAGREED', toUInt64(t.disagreed), t.compared > 0, 0, 0),
        -- 추가 검증 이의(지표 16)
        ('APPEAL_OPENED', toUInt64(t.opened), ops_ok, 0, 0),
        ('APPEAL_DECIDED', toUInt64(t.decided), ops_ok, 0, 0),
        ('APPEAL_UPHELD', toUInt64(t.upheld), ops_ok, 0, 0)
    ] as x
    union all
    select event_id, 'COMMAND', command_kind, n, 1, 0, 0 from command
    union all
    select event_id, 'CS_CASE', kind, n, 1, 0, 0 from cs
    union all
    select event_id, x.1, journey, x.2, 1, 0, 0 from slo array join [('SLO_REQUEST', requests), ('SLO_ERROR', errors), ('SLO_ALLOWED_MICRO', allowed_micro)] as x
) as l
left join o on o.event_id = l.event_id
{% endset %}
{{ onsale_or(body) }}
