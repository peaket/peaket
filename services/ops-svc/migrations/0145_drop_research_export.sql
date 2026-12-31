-- 연구 내보내기를 거둔다(ADR-0666 결정 3, F-04-24). 코드가 먼저 사라졌으므로 이 표를 읽는 앱은 없다.
-- 가명정보 처리 기록 pseudonymization_log는 보관 기간(파기 뒤 3년)이 있어 남긴다. 통계작성 기록도 같은 표에 쓴다.
-- 표를 지우면 그 표의 인덱스와 권한도 함께 사라진다.
-- peaket:rollback-floor 0145_drop_research_export.sql
DROP FUNCTION IF EXISTS research_export_denial_purge();
--> statement-breakpoint
DROP TABLE IF EXISTS research_export_denial;
--> statement-breakpoint
DROP TABLE IF EXISTS research_export;
--> statement-breakpoint
-- 역할은 DB 하나가 아니라 서버 전체의 것이다. 다른 DB가 아직 쓰고 있으면 지우지 못하므로 로그인만 막아 둔다.
DO $$
DECLARE
  target text;
BEGIN
  FOREACH target IN ARRAY ARRAY['ops_research_purge_login', 'ops_research_purger'] LOOP
    CONTINUE WHEN NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = target);
    EXECUTE format('REVOKE ALL ON SCHEMA public FROM %I', target);
    BEGIN
      EXECUTE format('DROP ROLE %I', target);
    EXCEPTION WHEN dependent_objects_still_exist THEN
      EXECUTE format('ALTER ROLE %I NOLOGIN', target);
    END;
  END LOOP;
END
$$;
