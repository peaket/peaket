-- trust_raw_writer의 권한(F-04-21-trust 계획 §4.2, FIX-trust-grant, ADR-0444 결정 2).
-- 이 파일이 trust_raw_writer 권한의 유일한 원천이다. analytics/0001_users.sql은 사용자만 만들고 권한을 주지 않는다.
-- 먼저 옛 데이터베이스 단위 INSERT(trust 전체)를 걷는다. 옛 analytics/0001을 이미 적용한 저장소에도 넓은 권한이 남지 않게 한다.
--   데이터베이스 단위를 걷으면 그 아래 표 단위 권한도 함께 사라지므로, 걷어 내기가 표 단위 INSERT보다 앞에 있어야 한다.
--   걷을 권한이 없으면 오류 없이 넘어간다(ClickHouse 24.12에서 확인). 여러 번 돌려도 결과는 (INSERT, trust, behavior_raw) 한 줄이다.
-- 이 파일은 사용자(trust_raw_writer)가 생긴 뒤에만 적용한다. 사용자 생성 전에 돌리면 실패한다.
-- SELECT는 주지 않는다. 읽기 길은 다음 슬라이스(기기 가명 찾기)에서 사용자·권한을 따로 정한다.
-- 적용 차례: analytics/0001_users.sql → trust/0001_behavior_raw.sql → trust/0002_trust_raw_grants.sql

REVOKE INSERT ON trust.* FROM trust_raw_writer;
GRANT INSERT ON trust.behavior_raw TO trust_raw_writer;
