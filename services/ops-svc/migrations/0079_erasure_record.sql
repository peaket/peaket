-- FEAT-erasure-log(소유자 결정 2026-12-24 D24-17, ADR-0555, FR-044): 개인정보 파기 기록과, 백업을 되살린 뒤 다시 지운 실행의 기록.
-- 개인정보 원문은 넣지 않는다. refs(계정·행 ID, 파티션 이름)는 40일 [가정] 뒤 비우고 종류·건수·시각만 남긴다.
-- 같은 내용이 S3 Object Lock 사본에 먼저 쓰인다. ops DB까지 옛날로 돌아가면 그 사본으로 다시 지운다.
CREATE TABLE IF NOT EXISTS "erasure_record" (
  "event_key" uuid PRIMARY KEY,
  "service" text NOT NULL,
  "target" text NOT NULL,
  "basis" text NOT NULL,
  "ref_kind" text NOT NULL,
  "refs" text[],
  "ref_count" integer NOT NULL,
  "tables" jsonb NOT NULL,
  "erased_at" timestamp with time zone NOT NULL,
  "recorded_at" timestamp with time zone NOT NULL,
  CONSTRAINT "erasure_record_basis_check" CHECK ("basis" IN ('WITHDRAWAL', 'RETENTION_EXPIRED')),
  CONSTRAINT "erasure_record_ref_kind_check" CHECK ("ref_kind" IN ('ACCOUNT', 'ROW', 'PARTITION')),
  CONSTRAINT "erasure_record_ref_count_check" CHECK ("ref_count" BETWEEN 1 AND 1000 AND ("refs" IS NULL OR cardinality("refs") = "ref_count"))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "erasure_record_service_idx" ON "erasure_record" ("service", "erased_at");
--> statement-breakpoint
-- 40일이 지난 대상 ID를 비울 행을 찾는다
CREATE INDEX IF NOT EXISTS "erasure_record_refs_idx" ON "erasure_record" ("erased_at") WHERE "refs" IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "erasure_reapply_run" (
  "id" uuid PRIMARY KEY,
  "service" text NOT NULL,
  "restored_to" timestamp with time zone NOT NULL,
  "plan" text NOT NULL,
  "requested_by" uuid NOT NULL,
  "approved_by" uuid NOT NULL,
  "result" text NOT NULL,
  "records" integer NOT NULL,
  "applied" integer NOT NULL,
  "changed" integer NOT NULL,
  "remaining" integer,
  "started_at" timestamp with time zone NOT NULL,
  "finished_at" timestamp with time zone NOT NULL,
  CONSTRAINT "erasure_reapply_run_plan_check" CHECK ("plan" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "erasure_reapply_run_approver_check" CHECK ("requested_by" <> "approved_by"),
  CONSTRAINT "erasure_reapply_run_result_check" CHECK ("result" IN ('SUCCESS', 'FAILURE'))
);
--> statement-breakpoint
-- ops_purge_writer: 파기 기록 넣기만(docs/data.md 조사 저장소 'DB 사용자'). ops_erasure_reader: 다시 지우는 작업이 기록을 읽고 실행 결과를 남긴다.
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['ops_purge_writer', 'ops_erasure_reader'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('CREATE ROLE %I NOLOGIN NOSUPERUSER NOBYPASSRLS', r);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r AND (rolsuper OR rolbypassrls)) THEN
      RAISE EXCEPTION '% 역할은 SUPERUSER·BYPASSRLS가 없어야 한다', r;
    END IF;
  END LOOP;
END
$$;
--> statement-breakpoint
-- 0015의 기본 권한이 ops_app에 새 표의 읽기·고치기·지우기를 준다. API 역할은 넣기만 하고 누구를 지웠는지 읽지 못한다
REVOKE ALL ON "erasure_record", "erasure_reapply_run" FROM ops_app;
--> statement-breakpoint
GRANT INSERT ON "erasure_record" TO ops_app, ops_purge_writer;
--> statement-breakpoint
-- ON CONFLICT (event_key) DO NOTHING이 이 칸을 읽는다
GRANT SELECT ("event_key") ON "erasure_record" TO ops_app, ops_purge_writer;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO ops_purge_writer, ops_erasure_reader;
--> statement-breakpoint
GRANT SELECT ON "erasure_record" TO ops_erasure_reader;
--> statement-breakpoint
GRANT INSERT ON "erasure_reapply_run" TO ops_erasure_reader;
