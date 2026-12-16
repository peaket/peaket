-- A-T24(analytics §3.2 brz_ops_fraud_summary, ADR-0470): 부정 예매 집계 표에 계정·사건 ID·사건 시각 열이 생기면 실패한다
select database, table, name
from system.columns
where database in ('bronze', 'staging')
  and table in ('brz_ops_fraud_summary', 'stg_ops_fraud_summary')
  and name in ('account_id', 'account_ref', 'case_id', 'case_ref', 'occurred_at', 'created_at', 'closed_at', 'appealed_at', 'actioned_at', 'removed_at')
