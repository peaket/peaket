-- 회차의 유보석이 바뀐 기록(docs/features/analytics.md §3.2, ADR-0720 결정 5). core-svc가 purchase-svc에서 읽어 수집 폴더 ref-reserved-seat/에
-- 판마다 파일 하나로 쓰고, 마감 실행기(close-runner)가 싣는다. 판(revision)은 바뀐 횟수라 클수록 새것이고, 새 판은 처음부터의 기록을 모두 담는다.
-- 등급이 빈 줄은 이 회차의 기록을 받았다는 표시다. 유보한 적이 없는 회차도 그 한 줄이 있다. 좌석 번호, 까닭, 사람은 없다.
CREATE TABLE IF NOT EXISTS bronze.brz_ref_reserved_seat ON CLUSTER '{cluster}'
(
    event_id    String,
    revision    UInt32,
    tier_id     LowCardinality(String),
    changed_at  DateTime64(3),
    change      Int32,
    loaded_at   DateTime64(3) DEFAULT now64(3)
)
ENGINE = ReplicatedMergeTree
ORDER BY (event_id, revision, tier_id, changed_at)
TTL toDateTime(loaded_at) + INTERVAL 90 DAY;
