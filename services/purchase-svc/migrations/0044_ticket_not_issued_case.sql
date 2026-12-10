-- F-06-3 T1 결제 뒤 미발권 CS 건 생산자(purchase-svc). 정본: docs/features/transfer-refund.md §7.1, ADR-0106, docs/data.md ticket_issue_job.
-- 기한 넘김(markOverdue)과 자동 재시도 멈춤(stop)이 후보 시각·신호를 한 번 적고, 발권 실행기 틱 끝이 ops-svc에 건을 연 뒤 2xx를 받은 시각을 적는다.
ALTER TABLE "ticket_issue_job" ADD COLUMN "not_issued_case_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "ticket_issue_job" ADD COLUMN "not_issued_case_reason" text;
--> statement-breakpoint
ALTER TABLE "ticket_issue_job" ADD COLUMN "not_issued_case_opened_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "ticket_issue_job" ADD CONSTRAINT "ticket_issue_job_not_issued_case_check"
  CHECK ("not_issued_case_reason" in ('DEADLINE_EXCEEDED', 'AUTO_RETRY_STOPPED')) NOT VALID;
--> statement-breakpoint
ALTER TABLE "ticket_issue_job" ADD CONSTRAINT "ticket_issue_job_not_issued_case_opened_check"
  CHECK ("not_issued_case_opened_at" is null or "not_issued_case_at" is not null) NOT VALID;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ticket_issue_job_not_issued_case_open_idx"
  ON "ticket_issue_job" ("not_issued_case_at")
  WHERE "not_issued_case_at" is not null and "not_issued_case_opened_at" is null;
