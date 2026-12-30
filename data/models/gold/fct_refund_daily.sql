{{ config(order_by='(event_id, run_id, day, tier_id, route)', partition_by='toYYYYMM(open_date)', ttl='open_date + INTERVAL 2 YEAR') }}
-- 날짜별 사실 잇기(analytics §4.3, F-04-6): carry_run이 있으면 carry_before 앞의 날은 앞 판에서 옮긴다(실버 90일 지움 뒤에도 R3 합이 맞게, macros/close.sql)
{% set body %}
-- F8 환불(날짜별, analytics §5.2): 날짜 × 회차 × 등급 × 경로. 돈이 실제로 돌아간 것만 센다(ADR-0670 결정 9). 정산서의 환급과 같은 뜻이다.
-- 온라인은 표 한 장의 환급이 끝날 때마다 하나씩 오는 REFUND_COMPLETED를 센다. REFUNDED는 마지막 취소의 금액만 싣고 회차 취소 알림으로도 나가서 세지 않는다.
-- COMPENSATED는 결제는 됐지만 발권하지 못해 전액 돌려준 주문이다. 매표소 취소는 돌아온 좌석이 싣고 온 금액이다. 이 둘의 건수는 그 등급이 든 판매의 수다
with o as ({{ open_of() }}),
r as (
    select c.event_id as event_id, {{ kst_date('c.occurred_at') }} as day,
           if(length(c.items) > 0, c.items[1].2, '') as tier_id,
           multiIf(c.refund_reason in ('USER', 'ACCOUNT_WITHDRAWAL'), 'SELF', c.refund_reason in ('EVENT_CANCELLED', 'EVENT_POSTPONED'), 'EVENT_CANCELLATION', 'EXCEPTION') as route,
           c.refund_amount as amount
    from {{ ref('slv_order') }} as c
    where {{ event_filter('c.event_id') }} and c.type = 'REFUND_COMPLETED'
    union all
    select c.event_id as event_id, {{ kst_date('min(c.occurred_at)') }}, item.2 as tier_id, 'COMPENSATED', sum(item.4)
    from {{ ref('slv_order') }} as c array join c.items as item
    where {{ event_filter('c.event_id') }} and c.type = 'COMPENSATED'
    group by event_id, c.order_ref, tier_id
    union all
    select event_id, {{ kst_date('min(occurred_at)') }}, tier_id, 'BOX_OFFICE', sum(refund_amount)
    from {{ ref('slv_seat_change') }}
    where {{ event_filter() }} and type = 'RETURNED' and sale_channel = 'WALKUP'
    group by event_id, order_ref, tier_id
)
select r.event_id as event_id, r.day as day, r.tier_id as tier_id, r.route as route,
       toUInt64(count()) as refunds, toInt64(sum(r.amount)) as refund_amount,
       any(if(o.event_id = '', r.day, o.open_day)) as open_date,
       {{ gold_cols() }}
from r left join o on o.event_id = r.event_id
group by event_id, day, tier_id, route
{% endset %}
{{ with_carry(body, 'day') }}
