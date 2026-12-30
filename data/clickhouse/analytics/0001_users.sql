-- 분석 저장소 층별 ClickHouse 사용자·설정 프로필·데이터베이스 단위 권한(docs/features/analytics.md §4.1·§11, OPS-210, wbs 4.3.7).
-- 적용 차례: 0001_users.sql → dbt build → 0002_reader_grants.sql → 0003_silver_access.sql. 0004_bot_sample_review.sql은 0001 뒤 아무 때나.
--   trust 데이터베이스에는 데이터베이스 단위 권한을 주지 않는다(표마다 준다, ADR-0444). trust_raw_writer의 권한은
--   data/clickhouse/trust/0002_trust_raw_grants.sql이 trust/0001_behavior_raw.sql 뒤에 준다.
--   표 단위 읽기 권한은 dbt가 표·뷰를 만든 뒤에만 줄 수 있어 0002로 나눴다.
-- 비밀번호는 배포가 환경 변수로 채운다(access-log/002_users.sql과 같은 꼴). 값은 Git에 두지 않는다.
-- 계정은 최소 권한이다: 쓰기 사용자는 자기 층만, 읽기 사용자는 정해진 층·표만 읽는다.
-- 재적용해도 같은 결과가 되게 IF NOT EXISTS를 쓴다(이미 있는 사용자·프로필·쿼터의 값은 바꾸지 않는다).

-- 1. 데이터베이스(브론즈·실시간 표는 각자 이전 실행기가 먼저 만들어도 된다)
CREATE DATABASE IF NOT EXISTS bronze;
CREATE DATABASE IF NOT EXISTS staging;
CREATE DATABASE IF NOT EXISTS silver;
CREATE DATABASE IF NOT EXISTS gold;
CREATE DATABASE IF NOT EXISTS archive;
CREATE DATABASE IF NOT EXISTS audit;
CREATE DATABASE IF NOT EXISTS rt;
CREATE DATABASE IF NOT EXISTS trust;

-- 2. 설정 프로필
-- 화면이 읽는 사용자: 읽기 전용, 쿼리마다 10초·2GiB. max_execution_time은 10초 안에서 낮출 수 있다.
CREATE SETTINGS PROFILE IF NOT EXISTS an_readonly_profile
  SETTINGS readonly = 1, max_execution_time = 10 CHANGEABLE_IN_READONLY, max_memory_usage = 2147483648,
           log_comment = '' CHANGEABLE_IN_READONLY;

-- 관제 실시간 읽기: 주 키를 반드시 쓰고 1초에서 끊는다(docs/streaming.md §4.3).
CREATE SETTINGS PROFILE IF NOT EXISTS an_rt_profile
  SETTINGS readonly = 1, max_execution_time = 1 CHANGEABLE_IN_READONLY, max_memory_usage = 1073741824, force_primary_key = 1;

-- 마감 실행기: 관제 조회를 막지 않게 메모리·스레드를 묶고 우선순위를 낮춘다(priority는 0이 가장 높고 100이 가장 낮다).
CREATE SETTINGS PROFILE IF NOT EXISTS an_transform_profile
  SETTINGS max_memory_usage = 4294967296, max_threads = 4, priority = 10;

-- 실버 조회(가명정보 취급자·연구 갈래): 읽기 전용, 60초·4GiB.
-- readonly = 1이면 질의가 설정을 바꿀 수 없다. 연구 내보내기의 Arrow 출력 설정 둘은 프로필 값과 같을 때만 통과하므로 여기 둔다(ADR-0526).
CREATE SETTINGS PROFILE IF NOT EXISTS an_forensic_profile
  SETTINGS readonly = 1, max_execution_time = 60 CHANGEABLE_IN_READONLY, max_memory_usage = 4294967296,
           output_format_arrow_compression_method = 'none', output_format_arrow_low_cardinality_as_dictionary = 0,
           log_comment = '' CHANGEABLE_IN_READONLY;

-- 3. 사용자
CREATE USER IF NOT EXISTS bronze_writer IDENTIFIED WITH sha256_password BY '${PEAKET_ANALYTICS_BRONZE_WRITER_PASSWORD}';
CREATE USER IF NOT EXISTS an_intake IDENTIFIED WITH sha256_password BY '${PEAKET_ANALYTICS_AN_INTAKE_PASSWORD}';
CREATE USER IF NOT EXISTS an_transform IDENTIFIED WITH sha256_password BY '${PEAKET_ANALYTICS_AN_TRANSFORM_PASSWORD}' SETTINGS PROFILE 'an_transform_profile';
CREATE USER IF NOT EXISTS an_ops_reader IDENTIFIED WITH sha256_password BY '${PEAKET_ANALYTICS_AN_OPS_READER_PASSWORD}' SETTINGS PROFILE 'an_readonly_profile';
CREATE USER IF NOT EXISTS an_partner_reader IDENTIFIED WITH sha256_password BY '${PEAKET_ANALYTICS_AN_PARTNER_READER_PASSWORD}' SETTINGS PROFILE 'an_readonly_profile';
CREATE USER IF NOT EXISTS an_ranking_reader IDENTIFIED WITH sha256_password BY '${PEAKET_ANALYTICS_AN_RANKING_READER_PASSWORD}' SETTINGS PROFILE 'an_readonly_profile';
CREATE USER IF NOT EXISTS an_grafana_reader IDENTIFIED WITH sha256_password BY '${PEAKET_ANALYTICS_AN_GRAFANA_READER_PASSWORD}' SETTINGS PROFILE 'an_readonly_profile';
CREATE USER IF NOT EXISTS an_forensic_reader IDENTIFIED WITH sha256_password BY '${PEAKET_ANALYTICS_AN_FORENSIC_READER_PASSWORD}' SETTINGS PROFILE 'an_forensic_profile';
CREATE USER IF NOT EXISTS an_rt_reader IDENTIFIED WITH sha256_password BY '${PEAKET_ANALYTICS_AN_RT_READER_PASSWORD}' SETTINGS PROFILE 'an_rt_profile';
CREATE USER IF NOT EXISTS an_audit_reader IDENTIFIED WITH sha256_password BY '${PEAKET_ANALYTICS_AN_AUDIT_READER_PASSWORD}' SETTINGS PROFILE 'an_readonly_profile';
CREATE USER IF NOT EXISTS rt_writer IDENTIFIED WITH sha256_password BY '${PEAKET_ANALYTICS_RT_WRITER_PASSWORD}';
CREATE USER IF NOT EXISTS trust_raw_writer IDENTIFIED WITH sha256_password BY '${PEAKET_ANALYTICS_TRUST_RAW_WRITER_PASSWORD}';

-- 4. 쿼터(요청을 받은 서버마다 센다. 클러스터 전체 상한은 서버 수만큼 커진다, analytics §11)
CREATE QUOTA IF NOT EXISTS an_ops_quota FOR INTERVAL 1 minute MAX queries = 300 TO an_ops_reader;
CREATE QUOTA IF NOT EXISTS an_partner_quota FOR INTERVAL 1 minute MAX queries = 300 TO an_partner_reader;
CREATE QUOTA IF NOT EXISTS an_grafana_quota FOR INTERVAL 1 minute MAX queries = 120 TO an_grafana_reader;

-- 5. 데이터베이스 단위 권한
-- 원본 적재 작업자: 브론즈에 넣기만 한다.
GRANT INSERT ON bronze.* TO bronze_writer;

-- 수집 버킷 적재: 브론즈 기준 자료·운영 기록·비용·SLO 표와 적재 기록에 넣고, S3에서 읽는다.
GRANT SELECT, INSERT, CREATE TABLE ON bronze.* TO an_intake;
GRANT S3 ON *.* TO an_intake;

-- 마감 실행기: staging·silver·gold를 만들고 고치고, 브론즈를 읽고, 아카이브를 쓰고 읽는다.
GRANT SELECT ON bronze.* TO an_transform;
-- 데이터베이스는 이 파일이 이미 만들지만, dbt와 마감 실행기가 시작할 때 CREATE DATABASE IF NOT EXISTS를 부르고 ClickHouse는 있어도 권한을 본다(ADR-0664)
GRANT CREATE DATABASE ON staging.* TO an_transform;
GRANT CREATE DATABASE ON silver.* TO an_transform;
GRANT CREATE DATABASE ON gold.* TO an_transform;
GRANT SELECT, INSERT, CREATE TABLE, CREATE VIEW, DROP TABLE, ALTER, TRUNCATE, OPTIMIZE ON staging.* TO an_transform;
GRANT SELECT, INSERT, CREATE TABLE, CREATE VIEW, DROP TABLE, ALTER, TRUNCATE, OPTIMIZE ON silver.* TO an_transform;
GRANT SELECT, INSERT, CREATE TABLE, CREATE VIEW, DROP TABLE, ALTER, TRUNCATE, OPTIMIZE ON gold.* TO an_transform;
GRANT SELECT ON rt.* TO an_transform;
GRANT SELECT, INSERT ON archive.* TO an_transform;
GRANT S3 ON *.* TO an_transform;

-- 공연 리포트·비교 대시보드: 골드와 아카이브만 읽는다. 골드에는 사람 단위 행이 없다.
GRANT SELECT ON gold.* TO an_ops_reader;
GRANT SELECT ON archive.* TO an_ops_reader;
GRANT SELECT ON gold.* TO an_grafana_reader;
GRANT SELECT ON archive.* TO an_grafana_reader;

-- 관제 실시간 읽기: rt 원시 표·뷰만 읽는다. 브론즈 좌석 기준 자료는 0002에서 더한다.
GRANT SELECT ON rt.* TO an_rt_reader;

-- 실시간 표 적재 작업자: rt에 넣기만 한다.
GRANT INSERT ON rt.* TO rt_writer;

-- 대기 중 재평가 작업자(trust_raw_writer): 여기서는 권한을 주지 않는다. trust.behavior_raw 표 단위 INSERT는
-- data/clickhouse/trust/0002_trust_raw_grants.sql이 옛 데이터베이스 단위 권한을 걷은 뒤 준다(ADR-0444).
