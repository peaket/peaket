-- 공연일 + 30일에 원래 IP를 바꾼 값으로 줄인 요청 기록과, 줄이는 일만 하는 사용자(ADR-0668 결정 4, ADR-0700, F-04-28).
-- 원래 IP(ip)·암호화 연결 지문(ja4)·끝단 봇 라벨(edge_bot_labels)은 칸이 없다. ip_ref는 회차마다 만들고 버리는 키로 바꾼 값이라
-- 같은 회차 안에서만 같은 IP인지 견줄 수 있다. ingested_at과 ingest_rank는 원래 값을 옮겨 판의 범위를 지킨다.
CREATE TABLE IF NOT EXISTS inv.inv_request_reduced ON CLUSTER '{cluster}'
(
    event_id         String,
    request_id       String,
    ts               DateTime64(3),
    ingested_at      DateTime64(3),
    journey_id       String,
    gateway          LowCardinality(String),
    route_kind       LowCardinality(String),
    status           UInt16,
    account_id       String,
    pid              String,
    ip_ref           String,
    asn              UInt32,
    net_class        LowCardinality(String),
    device_ref       String,
    retain_until     DateTime64(3),
    ingest_rank      UInt64
)
ENGINE = ReplicatedReplacingMergeTree(ingest_rank)
PARTITION BY event_id
ORDER BY (event_id, request_id)
TTL toDate(retain_until) + INTERVAL 30 DAY DELETE;

GRANT SELECT(event_id, retain_until) ON inv.inv_request_reduced TO inv_purger;

-- inv_reducer: 파기 작업이 줄일 때만 쓴다. 판 해시를 다시 계산하려고 다섯 표를 읽고, 줄인 표에만 넣는다. 지우기는 inv_purger가 한다.
CREATE USER IF NOT EXISTS inv_reducer IDENTIFIED WITH sha256_password BY '{inv_reducer_password}';
GRANT SELECT ON inv.inv_request TO inv_reducer;
GRANT SELECT ON inv.inv_step TO inv_reducer;
GRANT SELECT ON inv.inv_behavior TO inv_reducer;
GRANT SELECT ON inv.inv_link TO inv_reducer;
GRANT SELECT, INSERT ON inv.inv_request_reduced TO inv_reducer;
