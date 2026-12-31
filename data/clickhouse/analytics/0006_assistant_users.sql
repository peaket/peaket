-- 분석 도우미의 ClickHouse 사용자 둘과 설정 프로필(docs/features/analytics.md §8.6.3·§8.6.8·§11, ADR-0669 결정 3·15, F-04-32).
-- 적용 차례: 0001_users.sql → 이 파일 → dbt build(뷰의 주인이 먼저 있어야 뷰를 만든다) → 0007_assistant_views.sql.
-- 재적용해도 같은 결과가 되게 IF NOT EXISTS를 쓴다.

-- 1. 읽기 전용, 질의마다 10초·2GiB·1억 줄 읽기·결과 1,000줄. SQL_event_ids는 이번 질의가 볼 회차 목록이고 비면 한 줄도 나오지 않는다.
-- 시간은 10초 안에서만 낮출 수 있다. 회차 목록은 SQL 안에서도 바꿀 수 있는 설정값이라 서버가 SETTINGS가 든 SQL을 거절한다.
CREATE SETTINGS PROFILE IF NOT EXISTS an_assistant_profile
  SETTINGS readonly = 1, max_execution_time = 10 MAX 10 CHANGEABLE_IN_READONLY, max_memory_usage = 2147483648,
           max_rows_to_read = 100000000, max_result_rows = 1000, max_result_bytes = 1048576, result_overflow_mode = 'throw',
           max_concurrent_queries_for_user = 3, log_comment = '' CHANGEABLE_IN_READONLY,
           SQL_event_ids = '' CHANGEABLE_IN_READONLY;

-- 2. 뷰의 주인. 로그인할 수 없고, 뷰가 이 권한으로 골드를 읽는다.
CREATE USER IF NOT EXISTS an_assistant_owner HOST NONE;
GRANT SELECT ON gold.* TO an_assistant_owner;
GRANT SET DEFINER ON an_assistant_owner TO an_transform;

-- 3. ops-svc의 분석 도우미가 쓰는 사용자. 권한은 0007이 전용 뷰에만 준다.
CREATE USER IF NOT EXISTS an_assistant_reader IDENTIFIED WITH sha256_password BY '${PEAKET_ANALYTICS_AN_ASSISTANT_READER_PASSWORD}' SETTINGS PROFILE 'an_assistant_profile';
