-- 신뢰 원시 표(trust.behavior_raw) DDL(F-04-21-trust, docs/streaming.md §5.4).
-- 운영 모양(ON CLUSTER·ReplicatedMergeTree)으로 적는다. 한 대짜리 로컬·CI ClickHouse는 이전 실행기
-- (services/trust-reassess/src/migrate.ts)가 ON CLUSTER 구를 지우고 ReplicatedMergeTree를 MergeTree로 바꾼다.
-- 재평가 작업자는 이 표에 INSERT만 한다(trust_raw_writer, 표 단위 권한은 trust/0002_trust_raw_grants.sql이 준다, ADR-0444).
-- 여정 ID 열은 두지 않는다(개인정보 최소화, docs/security/data-classification.md 행동 신호 행). 30일 뒤 자동 파기한다.
-- 같은 사건을 다시 실을 수 있어 표는 중복을 허용한다. 중복은 30일 TTL과 후보 계약 eventKey로 지운다.

CREATE DATABASE IF NOT EXISTS trust ON CLUSTER '{cluster}';

CREATE TABLE IF NOT EXISTS trust.behavior_raw ON CLUSTER '{cluster}'
(
    event_id         LowCardinality(String),
    event_key        UUID,
    pid              String,
    device_ref       String,
    ref_missing      Bool,
    screen           LowCardinality(String),   -- LOBBY·EVENT_DETAIL만
    net_class        LowCardinality(String),   -- 없으면 ''
    asn              Nullable(UInt32),
    features_json    String,                   -- 계약 features만, 없으면 ''
    ts               DateTime64(3),
    received_at      DateTime64(3),
    kafka_partition  UInt32,
    kafka_offset     UInt64,
    loaded_at        DateTime64(3) DEFAULT now64(3)
)
ENGINE = ReplicatedMergeTree
PARTITION BY toYYYYMMDD(ts)
ORDER BY (event_id, ts)
TTL toDateTime(ts) + INTERVAL 30 DAY;
