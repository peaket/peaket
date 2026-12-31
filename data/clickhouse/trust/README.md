# 신뢰 원시 표 이전 안내

`trust.behavior_raw`는 대기 중 재평가 작업자(`services/trust-reassess`)가 `telemetry.behavior`의 행동 신호를
30일 동안 보관하는 원시 표다. 재평가 후보를 만드는 동안 같은 입력을 다시 볼 수 있게 두고, 그 뒤 자동으로 파기한다.

## 적용 차례

1. `analytics/0001_users.sql` — `trust` 데이터베이스와 `trust_raw_writer` 사용자를 만든다. 권한은 주지 않는다(ADR-0444).
2. `trust/0001_behavior_raw.sql` — `trust.behavior_raw` 표를 만든다. `migrate` 명령이 이 파일만 적용한다.
3. `trust/0002_trust_raw_grants.sql` — 옛 데이터베이스 단위 권한(`INSERT ON trust.*`)을 걷고 `trust_raw_writer`에
   `trust.behavior_raw` 표 단위 `INSERT`만 준다. 여러 번 돌려도 결과는 같다. 사용자가 생긴 뒤에만 적용할 수 있어
   `migrate` 명령에서 빼 두었고, 배포·통합 시험 조립이 2번 뒤에 적용한다.
4. `trust/0003_behavior_aggregate_read.sql` — 마감 실행기 사용자 `an_transform`에 회차·사건 키·시각 칸의 읽기만 준다(행동의 장기 집계,
   docs/data.md §6). 2번 뒤에 적용한다.

`0002`를 1번보다 먼저 돌리면 사용자가 없어 실패한다. `0001`은 `IF NOT EXISTS`라 여러 번 돌려도 같다.
3번을 빠뜨리면 재평가 작업자의 첫 `INSERT`가 권한 오류로 실패한다.

## 저장 모양

- `event_id`, `event_key`, `pid`, `device_ref`, `ref_missing`, `screen`, `net_class`, `asn`, `features_json`,
  `ts`, `received_at`, `kafka_partition`, `kafka_offset`, `loaded_at` 칸만 둔다.
- 여정 ID(개인정보 추적 값)는 열로도 값으로도 싣지 않는다. `features_json`에는 계약 `features` 객체만 넣는다.
- 같은 묶음을 다시 실을 수 있어 중복을 허용한다. 30일 TTL(`toDateTime(ts) + INTERVAL 30 DAY`)이 지난 행은 자동으로 지운다.
- 정렬은 `ORDER BY (event_id, ts)`, 파티션은 적재 날짜(`toYYYYMMDD(ts)`)다.

## 환경별 차이

- 운영: `ReplicatedMergeTree`와 `ON CLUSTER '{cluster}'`를 그대로 쓴다. ClickHouse 26.8 LTS를 대상으로 한다.
- 로컬·CI: 한 대짜리 ClickHouse에는 복제본이 없어 이전 실행기가 `ON CLUSTER` 구를 지우고 `ReplicatedMergeTree`를
  `MergeTree`로 바꾸며 중복 거르기 창(`non_replicated_deduplication_window`)을 켠다.
- 통합 시험 이미지는 `clickhouse/clickhouse-server:24.12`다(운영 대상과 다르다). 로컬 kind와 데모에는 ClickHouse가 없어
  이 작업자를 끝까지 띄울 수 없다. 그래서 `PEAKET_TRUST_CLICKHOUSE_URL`이 없으면 시작하지 않는다.

## 권한

`trust_raw_writer`는 `trust.behavior_raw`에 `INSERT`만 한다. `SELECT`는 주지 않는다. `an_transform`은 회차·사건 키·시각 칸만 읽는다. `trust` 데이터베이스에는 누구에게도
데이터베이스 단위 권한(그 데이터베이스의 모든 표에 걸리는 권한)을 두지 않는다. 같은 데이터베이스의 봇 판정 표본 후보 원장 세 표는
`bot_sample_writer`만 쓰므로, 데이터베이스 단위로 주면 원장에도 쓸 수 있게 된다(ADR-0444). 새 표를 더하는 파일은 그 표의 권한을
표 단위로 함께 준다. 분석 읽기 사용자(`an_ops_reader` 등)에게도
이 표를 주지 않는다. 행동 신호의 조사 읽기는 별도 저장소(`inv`)가 맡는다.
