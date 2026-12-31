-- 구매 세션 누적 스냅샷(analytics §5.4 slv_purchase_session): 구매 세션 가명 1행. 시작·끝 사건, 홀드 시도, 주문·결제·발권 시각을 잇는다.
-- 봇 범주는 입장 토큰(admission_ref)으로 대기 기록을, 대기 번호로 판정을 찾아 붙인다(analytics §8.2, F-04-25). 이어지지 않으면 'UNKNOWN'이다.
{{ config(order_by='(event_id, purchase_session_ref)', partition_by='toYYYYMM(open_date)', ttl='toDateTime(source_loaded_at) + INTERVAL 90 DAY') }}
with s as (
    select event_id, purchase_session_ref,
           anyIf(admission_ref, record = 'PurchaseSessionStarted') as admission_ref,
           minIf(started_at, record = 'PurchaseSessionStarted') as started_at,
           maxIf(ended_at, record = 'PurchaseSessionEnded') as ended_at,
           anyIf(end_reason, record = 'PurchaseSessionEnded') as end_reason,
           max(source_loaded_at) as source_loaded_at
    from (select * from {{ ref('stg_purchase_session') }} where {{ event_filter() }} order by kafka_partition, kafka_offset limit 1 by event_key)
    group by event_id, purchase_session_ref
),
h as (
    select event_id, purchase_session_ref,
           count() as hold_attempts,
           minIf(occurred_at, result = 'HELD') as first_hold_at,
           argMin(result, occurred_at) as first_hold_result,
           any(mode) as assignment
    from {{ ref('slv_hold_attempt') }} where {{ event_filter() }}
    group by event_id, purchase_session_ref
),
-- 구매 세션 번호는 주문 생성(CREATED)에만 실린다. 뒤 단계는 주문 번호로 잇는다(ADR-0150)
session_order as (
    select event_id, order_ref, any(purchase_session_ref) as session_ref -- 칸 이름과 같으면 where가 이 집계로 읽혀 184 오류가 난다
    from {{ ref('slv_order') }} where {{ event_filter() }} and type = 'CREATED' and purchase_session_ref != ''
    group by event_id, order_ref
),
o as (
    select so.event_id as event_id, so.session_ref as purchase_session_ref,
           minIf(e.occurred_at, e.type = 'CREATED') as order_created_at,
           minIf(e.occurred_at, e.type = 'ACCEPTED') as payment_accepted_at,
           minIf(e.occurred_at, e.type = 'APPROVED') as approved_at,
           minIf(e.occurred_at, e.type = 'CONFIRMED') as confirmed_at,
           maxIf(length(e.items), e.type = 'CREATED') as tickets
    from {{ ref('slv_order') }} as e
    inner join session_order as so on so.event_id = e.event_id and so.order_ref = e.order_ref
    where {{ event_filter('e.event_id') }}
    group by event_id, purchase_session_ref
),
entry as (
    select e.event_id as event_id, e.admission_ref as admission_ref, any(e.queue_entry_ref) as entry_ref, any(c.bot_class) as entry_class
    from (select * from {{ ref('slv_queue_entry') }} where {{ event_filter() }} and admission_ref != '') as e
    left join ({{ entry_class_rows() }}) as c on c.event_id = e.event_id and c.queue_entry_ref = e.queue_entry_ref
    group by event_id, admission_ref
),
open_of as (
    select event_id, {{ kst_date('open_at') }} as open_day from {{ ref('stg_ref_event') }} where {{ event_filter() }}
)
select s.event_id as event_id, s.purchase_session_ref as purchase_session_ref, s.admission_ref as admission_ref, s.started_at, s.ended_at, s.end_reason,
       h.hold_attempts, h.first_hold_at, h.first_hold_result, h.assignment,
       o.order_created_at, o.payment_accepted_at, o.approved_at, o.confirmed_at, o.tickets,
       en.entry_ref as queue_entry_ref, if(en.entry_class = '', 'UNKNOWN', en.entry_class) as bot_class,
       s.source_loaded_at,
       -- 파티션 키는 Nullable이면 안 된다(시작 사건이 없으면 끝 사건, 그것도 없으면 적재 날)
       if(op.event_id = '', {{ kst_date('coalesce(s.started_at, s.ended_at, s.source_loaded_at)') }}, op.open_day) as open_date
from s
left join h on h.event_id = s.event_id and h.purchase_session_ref = s.purchase_session_ref
left join o on o.event_id = s.event_id and o.purchase_session_ref = s.purchase_session_ref
left join entry as en on en.event_id = s.event_id and en.admission_ref = s.admission_ref
left join open_of as op on op.event_id = s.event_id
