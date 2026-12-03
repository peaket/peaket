-- F-06-5 OPS-275 잔여: 접속기록 이상 건의 근거와 하루 탐지 실행 기록(ADR-0405 결정 3·5, docs/data.md access_finding_evidence·access_review_run).
-- 근거는 개인정보 원문 없이 대상 수와 요약만 둔다(ADR-0049): 접속지는 가린 대역(IPv4 /24, IPv6 /48)뿐이고 사유·대상 팬 계정은 없다.
-- 하루 탐지가 점검 구간 처음부터 다시 읽어 누적 값을 내므로 근거는 이상 건마다 한 행이고, 건수가 같거나 클 때만 바꾼다(앱 upsert).
-- 두 표 모두 점검 기록이라 지우지 않는다(ops_app에 DELETE 없음, 0047과 같다).
CREATE TABLE IF NOT EXISTS "access_finding_evidence" (
  "finding_id" uuid PRIMARY KEY REFERENCES "access_finding" ("id"),
  "rule" text NOT NULL,
  "access_count" integer NOT NULL,
  "target_count_total" bigint NOT NULL,
  "first_occurred_at" timestamp with time zone NOT NULL,
  "last_occurred_at" timestamp with time zone NOT NULL,
  "access_ids" uuid[] NOT NULL,
  "kst_hours" smallint[] DEFAULT '{}' NOT NULL,
  "source_networks" text[] DEFAULT '{}' NOT NULL,
  "updated_at" timestamp with time zone NOT NULL,
  CONSTRAINT "access_finding_evidence_rule_check" CHECK ("rule" in ('REPEAT_DOWNLOAD', 'BULK_DOWNLOAD', 'OFF_HOURS', 'OUTSIDE_IP', 'OUT_OF_SCOPE', 'INV_CASE_VOLUME', 'INV_EXPORT_VOLUME', 'MANUAL_REVIEW')),
  CONSTRAINT "access_finding_evidence_count_check" CHECK ("access_count" >= 1 and "target_count_total" >= 0),
  CONSTRAINT "access_finding_evidence_time_check" CHECK ("last_occurred_at" >= "first_occurred_at"),
  CONSTRAINT "access_finding_evidence_ids_check" CHECK (cardinality("access_ids") between 1 and 100 and cardinality("access_ids") <= "access_count"),
  CONSTRAINT "access_finding_evidence_hours_check" CHECK ("kst_hours" <@ '{0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23}'::smallint[]),
  CONSTRAINT "access_finding_evidence_networks_check" CHECK (cardinality("source_networks") <= 20)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "access_review_run" (
  "id" uuid PRIMARY KEY,
  "runner" text NOT NULL,
  "result" text NOT NULL,
  "reason" text,
  "period" text,
  "findings_created" integer DEFAULT 0 NOT NULL,
  "findings_skipped" integer DEFAULT 0 NOT NULL,
  "rules_unconfigured" text[] DEFAULT '{}' NOT NULL,
  "started_at" timestamp with time zone NOT NULL,
  "finished_at" timestamp with time zone NOT NULL,
  CONSTRAINT "access_review_run_runner_check" CHECK ("runner" in ('CRONJOB', 'IN_PROCESS')),
  CONSTRAINT "access_review_run_result_check" CHECK ("result" in ('SUCCESS', 'FAILURE', 'SKIPPED')),
  CONSTRAINT "access_review_run_reason_check" CHECK (("result" = 'SUCCESS' and "reason" is null) or ("result" <> 'SUCCESS' and "reason" is not null and "reason" in ('NO_REVIEWER', 'CONFIG_INVALID', 'ERROR'))),
  CONSTRAINT "access_review_run_period_check" CHECK ("period" is null or "period" ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  CONSTRAINT "access_review_run_counts_check" CHECK ("findings_created" >= 0 and "findings_skipped" >= 0),
  CONSTRAINT "access_review_run_rules_check" CHECK ("rules_unconfigured" <@ '{OFF_HOURS,OUTSIDE_IP}'::text[]),
  CONSTRAINT "access_review_run_time_check" CHECK ("finished_at" >= "started_at")
);
--> statement-breakpoint
-- 마지막 성공 시각(지표 access_review_sweep_last_success_timestamp_seconds)을 읽는다
CREATE INDEX IF NOT EXISTS "access_review_run_result_finished_idx" ON "access_review_run" USING btree ("result", "finished_at");
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "access_finding_evidence" TO ops_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON "access_review_run" TO ops_app;
--> statement-breakpoint
-- 0015의 ALTER DEFAULT PRIVILEGES가 새 표에 DELETE를 미리 준다. 점검 기록은 지우지 않으므로 되돌린다.
REVOKE DELETE ON "access_finding_evidence", "access_review_run" FROM ops_app;
--> statement-breakpoint
REVOKE UPDATE ON "access_review_run" FROM ops_app;
