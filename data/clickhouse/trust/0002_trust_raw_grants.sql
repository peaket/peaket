-- trust_raw_writer의 표 단위 INSERT 권한(F-04-21-trust, 계획 §4.2).
-- analytics/0001_users.sql이 이미 GRANT INSERT ON trust.* TO trust_raw_writer를 주지만, 표 단위로도 명시한다.
-- 이 파일은 사용자(trust_raw_writer)가 생긴 뒤에만 적용한다. 사용자 생성 전에 돌리면 실패한다.
-- SELECT는 주지 않는다. 읽기 길은 다음 슬라이스(기기 가명 찾기)에서 사용자·권한을 따로 정한다.
-- 적용 차례: analytics/0001_users.sql → trust/0001_behavior_raw.sql → trust/0002_trust_raw_grants.sql

GRANT INSERT ON trust.behavior_raw TO trust_raw_writer;
