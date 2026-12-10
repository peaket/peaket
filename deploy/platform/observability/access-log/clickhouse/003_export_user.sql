-- F-01-8 T3: 대조·일 앵커·하루 사본 작업 전용 읽기 사용자.
-- 정본 data/clickhouse/access-log/002_users.sql의 사용자 넷은 수집기·관리자·수사·마이그레이션용이라
-- 하루 사본을 뜨는 작업이 쓸 최소 권한 읽기 사용자가 없다. T4에서 정본 002_users.sql로 합친다.
-- 비밀 값은 두지 않는다. External Secrets가 PEAKET_AL_EXPORT_PASSWORD를 채운 뒤 envsubst로 적용한다.
CREATE USER IF NOT EXISTS al_export IDENTIFIED WITH sha256_password BY '${PEAKET_AL_EXPORT_PASSWORD}';
GRANT SELECT ON access_log.access_log TO al_export;
-- 행 정책을 걸지 않는다: 대조는 게이트웨이 줄 전체 수와 identity 파드별 일련번호를 읽어야 한다.
-- INSERT·ALTER·DROP은 주지 않는다.
