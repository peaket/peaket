-- 부정 예매 사건 집계(analytics §3.2 brz_ops_fraud_summary, ADR-0171 결정 6, ADR-0470).
-- 같은 회차·사유 범주의 줄이 하루 1회·R3 때 다시 실려도 가장 늦게 실린 줄(loaded_at) 하나만 고른다.
select event_id, reason_category, case_count, appeal_requested_accounts, appeal_accepted_accounts, objection_accepted_accounts, actioned_accounts, actioned_tickets,
       loaded_at as source_loaded_at
from {{ source('bronze', 'brz_ops_fraud_summary') }}
where {{ event_filter() }}
order by loaded_at desc
limit 1 by event_id, reason_category
