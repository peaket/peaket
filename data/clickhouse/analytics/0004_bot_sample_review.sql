-- 봇 판정 표본 후보 원장(docs/features/bot-defense.md §13·§14, docs/data.md '봇 의심 판정 라벨', BOT-080, FR-049, ADR-0406).
-- 적용 차례: 0001_users.sql 뒤 아무 때나(dbt와 상관없다). 표를 만든 뒤 같은 파일에서 표 단위 권한을 준다.
-- trust는 원문 식별값을 30일만 두는 층이다. 브론즈·실버·골드와 섞지 않고, 분석 읽기 사용자는 원장만 읽는다.
-- 재적용해도 같은 결과가 되게 IF NOT EXISTS를 쓴다.

-- 1. 판정 사본(ops-svc bot-sample-ingest가 telemetry.trust-verdicts에서 싣는다)
-- 실시간 적용 판정(PASS·CHALLENGED), 그림자 판정(paired_event_key), 근거 판정(CHALLENGE_FAILED·HONEYPOT·BLOCKED·LABELED_BOT)만 온다.
-- 같은 사건을 다시 받아도 정렬 키(event_id, queue_entry_id, event_key)가 같아 합쳐진다.
CREATE TABLE IF NOT EXISTS trust.bot_sample_verdict
(
    event_id          UUID,
    event_key         UUID,
    queue_entry_id    String,
    pid               String,
    category          LowCardinality(String),
    source            LowCardinality(String),
    shadow            UInt8,
    paired_event_key  String,
    occurred_at       DateTime64(3),
    loaded_at         DateTime64(3) DEFAULT now64(3)
)
ENGINE = ReplacingMergeTree(loaded_at)
PARTITION BY toYYYYMMDD(occurred_at)
ORDER BY (event_id, queue_entry_id, event_key)
TTL toDateTime(occurred_at) + INTERVAL 30 DAY;

-- 2. 대기 기록 사본(같은 작업자가 telemetry.queue의 QueueEntryRecord에서 싣는다). pid는 ApplyLabel에만 쓴다
CREATE TABLE IF NOT EXISTS trust.bot_sample_queue
(
    event_id          UUID,
    queue_entry_id    String,
    pid               String,
    entered_at        DateTime64(3),
    event_key         UUID,
    loaded_at         DateTime64(3) DEFAULT now64(3)
)
ENGINE = ReplacingMergeTree(loaded_at)
PARTITION BY toYYYYMMDD(entered_at)
ORDER BY (event_id, queue_entry_id)
TTL toDateTime(entered_at) + INTERVAL 30 DAY;

-- 3. 표본 후보 원장. 칸은 ops-svc 읽기 어댑터(clickhouse-bot-review-source.ts)가 읽는 그대로다.
-- 범주가 없으면 빈 글이다(읽기 어댑터가 null로 읽는다). sessions는 집계 뒤의 세션 수다(접기 전에는 1).
-- retain_until(open_at + 30일)이 지나면 묶음·적용 판정별 한 줄로 접고 세션 가명·pid·판정 키·타임라인·근거를 비운다.
-- TTL의 SET은 칸을 그대로 받는 집계 함수만 된다(상수·식은 24.12에서 'Not found column'). 그래서 늘 0인 보조 칸 never를
-- 조건으로 둔 anyIf(칸, never)로 빈 값(빈 글·0 UUID·빈 배열)을 만든다. never는 아무도 쓰지 않는다(MATERIALIZED는 24.12 TTL에서 LOGICAL_ERROR).
-- 칸마다 SET을 다 적는다(빠진 LowCardinality 칸은 24.12 TTL에서 ILLEGAL_COLUMN). 접힌 줄의 timeline은 빈 글이고 읽기 어댑터는 빈 타임라인으로 읽는다.
CREATE TABLE IF NOT EXISTS trust.bot_sample_review
(
    event_id               UUID,
    review_batch           LowCardinality(String),
    applied_verdict        LowCardinality(String),
    verdict_event_key      UUID,
    session_ref            String,
    pid                    String,
    risk_band              LowCardinality(String) DEFAULT '',
    behavior_summary_band  LowCardinality(String) DEFAULT '',
    timeline               String DEFAULT '[]',
    evidence_available     Array(LowCardinality(String)),
    occurred_at            DateTime64(3),
    open_at                DateTime64(3),
    retain_until           DateTime64(3),
    sessions               UInt64 DEFAULT 1,
    never                  UInt8 DEFAULT 0
)
ENGINE = MergeTree
ORDER BY (event_id, review_batch, applied_verdict, verdict_event_key)
TTL toDateTime(retain_until) GROUP BY event_id, review_batch, applied_verdict
    SET verdict_event_key = anyIf(verdict_event_key, never),
        session_ref = anyIf(session_ref, never),
        pid = anyIf(pid, never),
        risk_band = anyIf(risk_band, never),
        behavior_summary_band = anyIf(behavior_summary_band, never),
        timeline = anyIf(timeline, never),
        evidence_available = anyIf(evidence_available, never),
        occurred_at = min(occurred_at),
        open_at = min(open_at),
        retain_until = max(retain_until),
        sessions = sum(sessions),
        never = max(never);

-- 4. 원장 쓰기 사용자: trust의 세 표만 넣고 읽는다(원장 만들기의 INSERT … SELECT)
CREATE USER IF NOT EXISTS bot_sample_writer IDENTIFIED WITH sha256_password BY '${PEAKET_ANALYTICS_BOT_SAMPLE_WRITER_PASSWORD}';
GRANT SELECT, INSERT ON trust.bot_sample_verdict TO bot_sample_writer;
GRANT SELECT, INSERT ON trust.bot_sample_queue TO bot_sample_writer;
GRANT SELECT, INSERT ON trust.bot_sample_review TO bot_sample_writer;

-- 5. ops-svc 표본 검토는 원장만 읽는다. 사본 두 표는 읽지 못한다
GRANT SELECT ON trust.bot_sample_review TO an_ops_reader;
