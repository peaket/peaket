-- 금액·시간·횟수는 음수가 없다(asvs analytics 1.4.2). 골드의 건수는 부호 없는 정수라 음수가 섞이면 아주 큰 수로 뒤집힌다. 그래서 실버에서 막고 빌드를 실패시킨다
select 'slv_order' as source, event_id, event_key from {{ ref('slv_order') }}
where {{ event_filter() }} and (amount < 0 or refund_amount < 0 or arrayExists(i -> i.4 < 0, items))
union all
select 'slv_payment_attempt', event_id, event_key from {{ ref('slv_payment_attempt') }}
where {{ event_filter() }} and (amount < 0 or latency_ms < 0 or attempt_no < 0)
union all
select 'slv_hold_attempt', event_id, event_key from {{ ref('slv_hold_attempt') }}
where {{ event_filter() }} and (latency_ms < 0 or retry_no < 0)
union all
select 'slv_settlement', event_id, event_key from {{ ref('slv_settlement') }}
where {{ event_filter() }} and (sales_amount < 0 or refund_amount < 0)
