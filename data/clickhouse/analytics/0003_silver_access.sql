-- 실버 조회 기록(docs/features/analytics.md §11, ASVS v5.0.0-16.1.1·16.2.1, OPS-210).
-- system.query_log의 기본 보관은 30일이라 관리 계정 접속기록 2년(NFR-017)을 못 채운다. 실버 표를 읽은
-- QueryFinish만 audit.silver_read_log에 복사하고, 그 표의 TTL을 2년으로 둔다. 읽기용 뷰는 audit.silver_read다.
-- 회차 ID는 질의 글의 event_id = '<UUID>', log_comment의 event_id=<UUID>, Settings['param_event_id'] 순서로 찾는다.
-- 계정 원문·행 값은 남기지 않는다. user·address·query_hash·tables만 남긴다.

-- system.query_log 표는 첫 flush 때 만들어진다. materialized view를 만들기 전에 한 번 내려 표를 만든다.
SYSTEM FLUSH LOGS;

CREATE TABLE IF NOT EXISTS audit.silver_read_log
(
    event_time       DateTime,
    user             LowCardinality(String),
    address          IPv6,
    query_id         String,
    query_hash       UInt64,
    event_id         String,
    tables           Array(LowCardinality(String)),
    query_duration_ms UInt64,
    read_rows        UInt64
)
ENGINE = MergeTree
ORDER BY (event_time, user)
TTL event_time + INTERVAL 2 YEAR;

-- system.query_log에 들어오는 QueryFinish를 실버 10표에 한해 복사한다. materialized view는 query_log가
-- 디스크로 내려갈 때 트리거된다(ClickHouse 24.12에서 확인).
CREATE MATERIALIZED VIEW IF NOT EXISTS audit.silver_read_mv TO audit.silver_read_log AS
SELECT
    event_time,
    user,
    address,
    query_id,
    normalized_query_hash AS query_hash,
    coalesce(
        nullIf(extract(query, 'event_id\\s*=\\s*\'([0-9a-fA-F-]{36})\''), ''),
        nullIf(extract(log_comment, 'event_id=([0-9a-fA-F-]{36})'), ''),
        nullIf(Settings['param_event_id'], ''),
        ''
    ) AS event_id,
    tables,
    query_duration_ms,
    read_rows
FROM system.query_log
WHERE type = 'QueryFinish'
  AND query_kind = 'Select'
  -- 표 이름은 질의 계획에서 읽는다. count()처럼 표를 읽지 않고 메타데이터만 보는 질의는 tables가 비므로
  -- 질의 글에서도 실버 표 이름을 찾는다.
  AND (
      hasAny(tables, [
          'silver.slv_event_sale',
          'silver.slv_hold_attempt',
          'silver.slv_order',
          'silver.slv_payment_attempt',
          'silver.slv_purchase_session',
          'silver.slv_queue_entry',
          'silver.slv_seat_change',
          'silver.slv_settlement',
          'silver.slv_ticket',
          'silver.slv_trust_label'
      ])
      OR positionCaseInsensitive(query, 'silver.slv_') > 0
  );

-- 접속기록 점검용 읽기 뷰. 2년 표만 읽는다. 정의자 권한이라 점검자에게 원천 표 권한을 주지 않는다.
CREATE OR REPLACE VIEW audit.silver_read SQL SECURITY DEFINER AS
SELECT event_time, user, address, query_id, query_hash, event_id, tables, query_duration_ms, read_rows
FROM audit.silver_read_log;

-- 점검자만 이 뷰를 읽는다. 다른 분석 사용자에게는 주지 않는다.
GRANT SELECT ON audit.silver_read TO an_audit_reader;
