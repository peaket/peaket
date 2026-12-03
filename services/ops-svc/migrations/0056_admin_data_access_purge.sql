-- F-06-5 OPS-275 잔여: 접속기록 admin_data_access의 보존 끝(retain_until) 파기(W8-audit2b 계획 §6 'T4 설계', docs/data.md admin_data_access_purge).
-- 행을 그냥 지우면 감사 체인의 ADMIN_DATA_ACCESS_RECORDED 원본 대조(sourceMatches)가 거짓(변조)이 된다. 그래서 파기 작업은 한 트랜잭션에서
--   행을 지우고(DELETE … RETURNING) 그 원래 행으로 체인에 ADMIN_DATA_ACCESS_PURGED(payload: rowSha256·purgeBatchId·purgedAt·retainUntil,
--   접속지·계정 원문 없음)와 admin_data_access_purge(행 ID·행 해시)를 남긴다. 셋은 함께 커밋되거나 함께 되돌려진다.
--   파기 역할에는 UPDATE를 주지 않아(행을 고치지 못하게) SELECT … FOR UPDATE 대신 DELETE … RETURNING으로 잠근다.
--   검증은 행이 없으면 이 표의 같은 행 해시로 대조한다.
-- 전용 역할 ops_audit_purge만 지울 수 있다. ops_app은 접속기록 행을 고치거나 지우지 못하고, 파기 기록을 쓰지 못한다(읽기는 검증에 쓴다).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ops_audit_purge') THEN
    CREATE ROLE ops_audit_purge NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ops_audit_purge' AND (rolsuper OR rolbypassrls)) THEN
    RAISE EXCEPTION 'ops_audit_purge 역할은 SUPERUSER·BYPASSRLS가 없어야 한다';
  END IF;
END
$$;
--> statement-breakpoint
-- CronJob의 DSN은 이 로그인 역할로 접속해 ops_audit_purge로 SET ROLE한다. 로그인 역할 자체에는 표 권한을 주지 않는다.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ops_audit_purge_login') THEN
    CREATE ROLE ops_audit_purge_login LOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ops_audit_purge_login' AND (rolsuper OR rolbypassrls)) THEN
    RAISE EXCEPTION 'ops_audit_purge_login 역할은 SUPERUSER·BYPASSRLS가 없어야 한다';
  END IF;
END
$$;
--> statement-breakpoint
-- 권한을 물려받지 않고(INHERIT FALSE) SET ROLE로만 쓴다: 로그인 역할로 붙은 것만으로는 접속기록을 읽거나 지우지 못한다
GRANT ops_audit_purge TO ops_audit_purge_login WITH INHERIT FALSE, SET TRUE;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "admin_data_access_purge" (
  "id" uuid PRIMARY KEY,
  "row_sha256" text NOT NULL,
  "retain_until" timestamp with time zone NOT NULL,
  "purged_at" timestamp with time zone NOT NULL,
  "batch_id" uuid NOT NULL,
  CONSTRAINT "admin_data_access_purge_sha_check" CHECK ("row_sha256" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "admin_data_access_purge_time_check" CHECK ("purged_at" > "retain_until")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "admin_data_access_purge_batch_idx" ON "admin_data_access_purge" USING btree ("batch_id");
--> statement-breakpoint
-- 파기 작업이 보존 끝이 지난 행을 retain_until 순으로 고른다
CREATE INDEX IF NOT EXISTS "admin_data_access_retain_idx" ON "admin_data_access" USING btree ("retain_until", "id");
--> statement-breakpoint
-- 파기 작업 한 번의 기록(드라이런 포함). 지표 admin_data_access_purge_*의 원천이다
CREATE TABLE IF NOT EXISTS "admin_data_access_purge_run" (
  "id" uuid PRIMARY KEY,
  "dry_run" boolean NOT NULL,
  "result" text NOT NULL,
  "candidates" integer DEFAULT 0 NOT NULL,
  "purged" integer DEFAULT 0 NOT NULL,
  "started_at" timestamp with time zone NOT NULL,
  "finished_at" timestamp with time zone NOT NULL,
  CONSTRAINT "admin_data_access_purge_run_result_check" CHECK ("result" in ('SUCCESS', 'FAILURE')),
  CONSTRAINT "admin_data_access_purge_run_counts_check" CHECK ("candidates" >= 0 and "purged" >= 0 and ("dry_run" = false or "purged" = 0)),
  CONSTRAINT "admin_data_access_purge_run_time_check" CHECK ("finished_at" >= "started_at")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "admin_data_access_purge_run_result_idx" ON "admin_data_access_purge_run" USING btree ("result", "finished_at");
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO ops_audit_purge;
--> statement-breakpoint
GRANT SELECT, DELETE ON "admin_data_access" TO ops_audit_purge;
--> statement-breakpoint
GRANT SELECT, INSERT ON "audit_chain" TO ops_audit_purge;
--> statement-breakpoint
GRANT SELECT, UPDATE ON "audit_chain_head" TO ops_audit_purge;
--> statement-breakpoint
GRANT SELECT, INSERT ON "admin_data_access_purge", "admin_data_access_purge_run" TO ops_audit_purge;
--> statement-breakpoint
-- 0015의 기본 권한이 ops_app에 새 표의 넣기·고치기·지우기를 준다. 파기 기록은 검증에 읽기만 한다. 실행 기록은 지표에 읽기만 한다
REVOKE INSERT, UPDATE, DELETE ON "admin_data_access_purge", "admin_data_access_purge_run" FROM ops_app;
--> statement-breakpoint
GRANT SELECT ON "admin_data_access_purge", "admin_data_access_purge_run" TO ops_app;
--> statement-breakpoint
-- 접속기록 행은 ops_app이 넣고 읽기만 한다(고치기·지우기는 파기 역할만, 지우기도 위 순서로만)
REVOKE UPDATE, DELETE ON "admin_data_access" FROM ops_app;
