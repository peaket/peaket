-- peaket:rollback-floor 0117_cs_case_deduction_gap_open.sql
-- 다음 파일(0125)이 옛 인덱스를 지우기 전의 확인과 되돌리기 하한. 트랜잭션 밖 파일에는 하한을 쓸 수 없어 여기에 둔다(docs/devops.md §7.2).
-- 옛 인덱스가 없으면 0117보다 앞선 앱의 ON CONFLICT는 맞는 인덱스를 찾지 못해 실패한다(42P10). 그 이미지로는 되돌리지 못하게 막는다.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_index WHERE indexrelid = to_regclass('public.cs_case_open_split_key') AND indisvalid AND indisunique) THEN
    RAISE EXCEPTION 'cs_case_open_split_key를 쓸 수 없어 옛 인덱스를 지우지 않는다';
  END IF;
END
$$;
