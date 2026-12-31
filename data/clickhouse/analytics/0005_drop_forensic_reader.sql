-- 연구 내보내기를 없애면서(ADR-0666 결정 3) 실버를 읽던 사용자와 프로필을 거둔다.
-- 0001·0002에서 줄을 빼도 이미 만든 저장소에는 남으므로 따로 지운다(ADR-0444와 같은 까닭).
-- 적용 차례: 0001_users.sql 뒤 아무 때나. 없으면 아무 일도 하지 않으므로 다시 돌려도 같다.
DROP USER IF EXISTS an_forensic_reader;
DROP SETTINGS PROFILE IF EXISTS an_forensic_profile;
