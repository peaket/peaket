-- 운영 기록 코드 가운데 수요 예측(docs/features/analytics.md §3.2 'brz_ops_forecast', ADR-0078 결정 1, ADR-0416 결정 5).
-- ops-svc가 T-30분 예측 줄을 남길 때 그 회차의 예측 줄 전부를 수집 폴더 ops-forecast/에 JSONEachRow로 쓰고, 마감 실행기(close-runner)가 싣는다.
-- 비율·예상 진입 인원은 중앙·상단 두 칸으로 나눈다(정본의 ratio·expected_entries를 ADR-0416이 고쳤다). 계정·자유 텍스트는 없다.
-- 브론즈 보관은 다른 원천과 같은 90일이다. 지난 회차 비율은 골드 fct_demand_forecast(2년)가 지킨다.
CREATE TABLE IF NOT EXISTS bronze.brz_ops_forecast ON CLUSTER '{cluster}'
(
    event_id         String,
    computed_at      DateTime64(3),
    basis            LowCardinality(String),
    subscriptions    UInt64,
    ratio_median     Float64,
    ratio_upper      Float64,
    past_rounds      UInt32,
    expected_median  UInt64,
    expected_upper   UInt64,
    proposed_tier    LowCardinality(String),
    loaded_at        DateTime64(3) DEFAULT now64(3)
)
ENGINE = ReplicatedMergeTree
ORDER BY (event_id, computed_at, basis)
TTL toDateTime(loaded_at) + INTERVAL 90 DAY;
