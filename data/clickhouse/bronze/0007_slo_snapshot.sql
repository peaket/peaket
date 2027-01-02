-- 판매 시작 시간대의 단계별 요청·실패와 목표(docs/features/analytics.md §3.2, ADR-0726). ops-svc의 일회 작업 ops-record-export가
-- 지표 창고에서 읽어 수집 폴더 ops-slo/에 회차마다 파일 하나로 쓰고, 마감 실행기(close-runner)가 싣는다.
-- 지표에는 회차 라벨이 없어 그 시간대의 서비스 전체 값이다. 같은 회차가 다시 실리면 스테이징이 가장 늦게 실린 줄을 고른다.
CREATE TABLE IF NOT EXISTS bronze.brz_slo_snapshot ON CLUSTER '{cluster}'
(
    event_id     String,
    journey      LowCardinality(String),
    window_from  DateTime64(3),
    window_to    DateTime64(3),
    requests     UInt64,
    errors       UInt64,
    target       Float64,
    loaded_at    DateTime64(3) DEFAULT now64(3)
)
ENGINE = ReplicatedMergeTree
ORDER BY (event_id, journey)
TTL toDateTime(loaded_at) + INTERVAL 90 DAY;
