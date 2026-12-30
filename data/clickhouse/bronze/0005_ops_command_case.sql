-- 운영 기록 코드 가운데 운영 명령과 CS 건(docs/features/analytics.md §3.2, ADR-0703). ops-svc의 일회 작업 ops-record-export가
-- 수집 폴더 ops-command/·ops-case/에 회차마다 파일 하나씩 쓰고, 마감 실행기(close-runner)가 싣는다.
-- 사유 글, 계정, 대상 번호는 없다. reason_code는 정해 둔 분류 코드만 담고 없으면 빈 글이다.
-- 같은 회차의 파일은 새로 쓸 때마다 전부 다시 실리므로 스테이징이 가장 늦게 실린 줄만 고른다.
CREATE TABLE IF NOT EXISTS bronze.brz_ops_command ON CLUSTER '{cluster}'
(
    command_id    String,
    seq           UInt32,
    command_kind  LowCardinality(String),
    type          LowCardinality(String),
    actor_role    LowCardinality(String),
    event_id      String,
    reason_code   LowCardinality(String),
    occurred_at   DateTime64(3),
    result        LowCardinality(String),
    dry_run       UInt8,
    loaded_at     DateTime64(3) DEFAULT now64(3)
)
ENGINE = ReplicatedMergeTree
ORDER BY (event_id, command_id, seq)
TTL toDateTime(loaded_at) + INTERVAL 90 DAY;

CREATE TABLE IF NOT EXISTS bronze.brz_ops_case ON CLUSTER '{cluster}'
(
    case_id      String,
    kind         LowCardinality(String),
    status       LowCardinality(String),
    event_id     String,
    reason_code  LowCardinality(String),
    opened_at    DateTime64(3),
    due_at       Nullable(DateTime64(3)),
    closed_at    Nullable(DateTime64(3)),
    outcome      LowCardinality(String),
    loaded_at    DateTime64(3) DEFAULT now64(3)
)
ENGINE = ReplicatedMergeTree
ORDER BY (event_id, case_id)
TTL toDateTime(loaded_at) + INTERVAL 90 DAY;
