# ADR-0399: 분석 저장소의 층별 접근과 실버 조회 기록

- **상태**: 채택(2026-12-03, 추천 적용). OPS-240·OPS-210의 남은 개인정보·보안 몫을 닫는다. 결정 1의 `trust_raw_writer`(trust INSERT)는 [ADR-0444](0444-trust-raw-writer-table-grant-only.md)가 `trust.behavior_raw` 표 단위 INSERT로 좁혔다(2026-12-07: 같은 데이터베이스에 표본 원장 세 표가 생겨 데이터베이스 단위 권한이 정본보다 넓어졌다).
- **관련**: [docs/features/analytics.md](../features/analytics.md) §4.1·§11, [docs/security/asvs/analytics.md](../security/asvs/analytics.md), [docs/security/data-classification.md](../security/data-classification.md) '백업 보존 상한과 파기', [docs/data.md](../data.md) `pseudonymization_log`, ADR-0053 결정 10, ADR-0171, ADR-0190 결정 5, [docs/review/plans/OPS-210.md](../review/plans/OPS-210.md)
- **관련 ID**: OPS-210, OPS-240, POL-027, NFR-017

## 맥락

- 분석 저장소 `bronze`·`silver`·`gold`·`rt`는 층마다 개인정보 등급이 다르다. 브론즈·실버는 회차별 가명 사건이고, 골드는 사람 단위 행이 없으며, 실시간 표는 사람 식별값이 없다. 그런데 ClickHouse 사용자·권한은 문서 표에만 있고 SQL이 없어, 운영에서 누가 어느 층을 읽는지 기계로 강제되지 않았다.
- 마감 실행기 `an_transform`은 한 회차를 다시 만들면서 메모리·스레드를 크게 쓴다. 같은 시각 관제 콘솔이 `rt`를 읽으므로, 마감 사용자에게 낮은 우선순위와 자원 상한을 주지 않으면 관제 조회가 밀린다(정본 §4.1 '동시 실행').
- 실버 조회는 가명정보 취급자·연구 갈래 내보내기·마감 실행기가 한다. 지금은 ClickHouse `system.query_log` 기본 보관 30일만 남아, 관리 계정 접속기록 2년(NFR-017)과 실버 조회 점검(FR-064)을 채울 기록이 없다.
- `pseudonymization_log` 표는 F-04-19가 만들었지만 연구 갈래 `SCIENTIFIC_RESEARCH` 줄만 쓴다. 정본 §11이 요구하는 통계작성 `STATISTICS` 줄은 마감 단계가 끝날 때 남기는 코드가 없다.
- ClickHouse 백업 보관은 `docs/security/data-classification.md`에 `7일 [가정]`으로 적혀 있다. ADR-0053 결정 10이 이미 7일을 골랐으므로 값을 새로 정할 필요는 없고, 표시만 확정으로 바꾸면 된다.

## 결정

1. **층별 사용자·권한을 SQL로 둔다.** `data/clickhouse/analytics/0001_users.sql`은 설정 프로필·사용자·데이터베이스 단위 권한·쓰기 사용자를 만들고, `0002_reader_grants.sql`은 dbt가 표·뷰를 만든 뒤 표 단위 읽기 권한을 준다.
   - 쓰기: `bronze_writer`(브론즈 INSERT), `an_intake`(브론즈 기준 자료·운영 기록·비용·SLO·적재 기록 INSERT와 S3 읽기), `rt_writer`(rt INSERT), `trust_raw_writer`(trust INSERT).
   - 마감: `an_transform`은 `staging`·`silver`·`gold`에 `CREATE TABLE, CREATE VIEW, DROP TABLE, ALTER, SELECT, INSERT, TRUNCATE, OPTIMIZE`, 브론즈 읽기, `archive` 읽기, S3 쓰기를 갖는다.
   - 읽기: `an_ops_reader`·`an_grafana_reader`는 gold·archive, `an_partner_reader`는 `gold.partner_sales_gold`, `an_ranking_reader`는 `gold.mtr_genre_ranking_daily`, `an_forensic_reader`는 실버 7표, `an_rt_reader`는 `rt`와 `bronze.brz_ref_seat_map`만 읽는다.
2. **마감 사용자는 관제 조회를 막지 않는다.** `an_transform_profile`에 `max_memory_usage=4GiB`, `max_threads=4`, `priority=10`을 둔다. 화면 읽기 사용자는 `readonly=1`, `max_execution_time=10`(10초 안에서 낮출 수 있음), `max_memory_usage=2GiB` 프로필을 쓰고, 1분 쿼터 300회(그라파나 120회)를 둔다. 관제 실시간 읽기 `an_rt_reader`는 `force_primary_key=1`, `max_execution_time=1`이다.
3. **실버 조회 기록은 2년 표로 복사한다.** `audit.silver_read_log`(TTL 2년)를 두고, `system.query_log`를 원천으로 하는 materialized view가 실버 10표를 읽은 `QueryFinish`만 `event_time`·`user`·`address`·`query_id`·`normalized_query_hash`·회차 ID·`tables`·실행 시간·읽은 행 수로 복사한다. 회차 ID는 질의 글의 `event_id = '<UUID>'`, `log_comment`의 `event_id=<UUID>` 순서로 찾는다. 매개변수 질의는 값이 query_log 설정에 남지 않으므로 응용 프로그램이 `log_comment`에 회차 ID를 넣는다(24.12 확인). 읽기용 `audit.silver_read` 뷰는 이 표만 읽고, 새 사용자 `an_audit_reader`만 읽는다.
4. **통계작성 가명정보 처리 기록은 마감 단계가 남긴다.** close-runner는 사실·지표 빌드가 끝난 뒤, 현재 판을 바꾸기 전에 ops-svc 내부 경로 `POST /internal/v1/ops/pseudonymization-log`를 부른다. ops-svc는 `pseudonymization_log`에 목적 `STATISTICS`, `items`(pid·계정·대기 참여·토큰·세션·구매 세션·주문·티켓·홀드 ID), `key_version`, `usage`(`kind: 'CLOSE_STAGE'`, `stage`, `runId`, `sourceLoadedAt`), `processed_from`, `destroy_due_at`(실버 `source_loaded_at` + 90일)을 쓴다.
   - 같은 `(eventId, stage, runId)`는 `pseudonymization_log_intake`가 한 번만 받는다. 기록이 실패하면 close-runner는 그 단계를 `FAILED`로 남기고 현재 판을 바꾸지 않는다. 다음 실행이 같은 키로 다시 시도한다.
   - 기록에는 계정 원문·IP·행 값을 넣지 않는다.
5. **ClickHouse 백업 보관 7일을 확정한다.** `docs/security/data-classification.md`의 `7일 [가정]`을 `7일(ADR-0053 결정 10에서 확정)`으로 바꾼다. 값과 검사기(7일)는 그대로다.

## 검토한 대안

- **읽기 사용자에게 `gold.*` 대신 표마다 GRANT**: dbt가 만드는 표가 늘 때마다 권한 SQL을 고쳐야 하고, 표가 생기기 전에는 GRANT가 실패한다. 골드는 사람 단위 행이 없으므로 `an_ops_reader`·`an_grafana_reader`는 데이터베이스 단위 읽기를 허용했다. 파트너·랭킹·연구·감사 사용자는 표 단위로 좁혔다.
- **실버 조회를 `system.query_log`만 두고 30일 보관**: 관리 계정 접속기록 2년을 못 채운다. 2년 표로 복사하는 materialized view를 골랐다.
- **실버 조회를 ops-svc가 주기적으로 긁어 `admin_data_access`에 넣기**: 2년 보관·접속기록 점검과 더 잘 맞지만, ClickHouse→ops-svc 배치·중복 제거·장애 복구가 더 필요하다. 이번에는 ClickHouse 안 2년 표와 조회 뷰로 닫고, 월간 점검 화면 연결은 T4로 남긴다.
- **close-runner가 ops PostgreSQL에 직접 쓰기**: 서비스 경계를 넘는다. 내부 HTTP와 전용 표로 나눴다.
- **가명정보 처리 기록을 리포트 API가 만들 때 남기기**: 리포트 API는 아직 없고, R0~R3 단계 중 리포트를 읽지 않는 단계도 있다. 마감 실행기가 단계마다 남기는 쪽이 빠짐이 없다.

## 결과와 트레이드오프

- 운영 배포는 `0001_users.sql` → dbt build → `0002_reader_grants.sql` → `0003_silver_access.sql` 차례로 적용해야 한다. 순서를 틀리면 표 단위 GRANT가 실패한다. 이 순서는 파일 머리 주석과 계획에 적는다.
- `system.query_log`에 materialized view를 붙이므로, 실버 조회마다 한 줄이 2년 표에 더해진다. 실버 조회는 사람이 하는 대량 조회와 마감 실행이 대부분이라 양이 작다. 저장소 비용은 조회 수에 비례한다.
- close-runner가 ops-svc에 의존한다. ops-svc가 멈추면 마감 판 바꾸기가 멈춘다. 법정 기록을 빠뜨리지 않기 위한 닫는 쪽 실패다. local·ci는 이 호출을 끄고, 운영은 `PEAKET_OPS_HTTP_URL`·`PEAKET_INTERNAL_TOKEN`이 없으면 시작하지 않는다.
- `pseudonymization_log` 행은 `STATISTICS` 목적이 단계마다 하나씩 쌓인다. 같은 회차·단계·판은 한 줄이라 재실행이 중복을 만들지 않는다.

## 되돌릴 조건과 확인

- 표 단위 GRANT가 dbt 표 이름과 어긋나 운영에서 권한 오류가 나면 `0002_reader_grants.sql`을 고치고, 0001의 데이터베이스 단위 읽기로 임시 완화한다.
- 실버 조회 기록 표가 월 1GB [가정]를 넘거나 query_log materialized view가 쓰기 지연을 만들면, 2년 표 대신 일별 Parquet 내보내기로 바꾼다.
- close-runner의 기록 호출이 5분 [가정] 안에 끝나지 않아 마감이 밀리면, 호출을 비동기 재시도 큐로 바꾼다.
- **확인**: (운영 적용 뒤 `audit.silver_read` 행 수·지연과 `pseudonymization_log` 단계별 행 수를 적는다)
