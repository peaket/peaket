-- 마감 실행기(an_transform)가 행동의 장기 집계를 세려고 읽는 칸(docs/data.md §6 '사용자 행동 신호 원시 데이터', ADR-0444의 표 단위 권한).
-- 회차·사건 키·시각만 준다. pid·기기 가명·망 번호·신호 값은 읽지 못한다. 여러 번 돌려도 결과는 같다.
-- 적용 차례: analytics/0001_users.sql → trust/0001_behavior_raw.sql → 이 파일
GRANT SELECT(event_id, event_key, ts) ON trust.behavior_raw TO an_transform;
