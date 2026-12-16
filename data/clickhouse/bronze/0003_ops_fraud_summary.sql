-- 부정 예매 사건 집계(docs/features/analytics.md §3.2 'brz_ops_fraud_summary', ADR-0171 결정 6, ADR-0470).
-- ops-svc 조사 모듈의 fraudSummaryJsonLines(camelCase JSONEachRow)를 수집 폴더 ops-fraud-summary/에 쓰고, 마감 실행기(close-runner)가
-- 이 snake_case 칸으로 옮겨 싣는다. 회차×사유 범주의 수만 담고 계정·사건 ID·사건 시각은 없다(적재 시각 loaded_at만 남는다).
-- 브론즈 보관은 다른 원천과 같은 90일이다. 지표 32·F11 부정 예매 칸은 gold가 2년 지킨다.
CREATE TABLE IF NOT EXISTS bronze.brz_ops_fraud_summary ON CLUSTER '{cluster}'
(
    event_id                     String,
    reason_category              LowCardinality(String),
    case_count                   UInt64,
    appeal_requested_accounts    UInt64,
    appeal_accepted_accounts     UInt64,
    objection_accepted_accounts  UInt64,
    actioned_accounts            UInt64,
    actioned_tickets             UInt64,
    loaded_at                    DateTime64(3) DEFAULT now64(3)
)
ENGINE = ReplicatedMergeTree
ORDER BY (event_id, reason_category)
TTL toDateTime(loaded_at) + INTERVAL 90 DAY;
