-- 증거 묶음의 Arrow 파일을 압축하지 않은 몸통으로 받는다(FX-T13, ADR-0619, docs/features/forensic-replay.md §6.7.6).
-- ClickHouse의 기본은 LZ4 압축이라 봉인한 파일을 포렌식 화면(ADR-0426)과 우리 도구가 열지 못했다. 읽기 전용이라 질의가 스스로 바꿀 수 없어 프로필에 둔다(연구 내보내기의 ADR-0526과 같다).
-- ALTER는 설정 목록을 통째로 바꾸므로 0002의 셋을 다시 적는다. 사용자를 만들지 않은 로컬에는 프로필이 없어 지나간다.
ALTER SETTINGS PROFILE IF EXISTS inv_reader_profile SETTINGS readonly = 1, max_execution_time = 60, max_memory_usage = 4294967296, output_format_arrow_compression_method = 'none';
