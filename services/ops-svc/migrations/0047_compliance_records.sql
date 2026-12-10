-- F-07-11(FR-034·063·064): 법정 자료 요청·제공 대장·보안 사고·접속기록 점검·법정 원본 표.
-- 정본: docs/data.md §2 data_request·data_request_approval·provision_ledger·security_incident·incident_filing·
--       access_review·access_finding과 openapi /v1/ops/compliance/**.
-- 바이트는 DB에 넣지 않는다. compliance_document는 메타데이터만이고 원본은 Blob 포트(운영 S3)가 맡는다.
-- 행 지우기는 주지 않는다(법정 기록). ops_app은 읽기·넣기·고치기만 한다.
CREATE TABLE "data_request" (
  "id" uuid PRIMARY KEY,
  "requested_by" text NOT NULL,
  "idempotency_key" uuid NOT NULL,
  "request_hash" text NOT NULL,
  "requester" text NOT NULL,
  "agency_name" text NOT NULL,
  "kind" text NOT NULL,
  "received_at" timestamp with time zone NOT NULL,
  "due_at" timestamp with time zone NOT NULL,
  "legal_basis" text NOT NULL,
  "purpose" text NOT NULL,
  "subjects" jsonb NOT NULL,
  "data_items" jsonb NOT NULL,
  "period_from" timestamp with time zone,
  "period_to" timestamp with time zone,
  "checklist" jsonb NOT NULL,
  "legal_basis_checked" boolean NOT NULL,
  "note" text DEFAULT '' NOT NULL,
  "status" text DEFAULT 'RECEIVED' NOT NULL,
  "refusal_reason" text,
  "extraction_scope" jsonb,
  "extraction_requested_by" uuid,
  "approval_expires_at" timestamp with time zone,
  "submission_sha256" bytea,
  "submitted_at" timestamp with time zone,
  "retain_until" timestamp with time zone,
  "version" integer DEFAULT 1 NOT NULL,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL,
  CONSTRAINT "data_request_status_check" CHECK ("status" in ('RECEIVED', 'REFUSED', 'PENDING_APPROVAL', 'APPROVED', 'EXTRACTED', 'SUBMITTED')),
  CONSTRAINT "data_request_requester_check" CHECK ("requester" in ('AGENCY', 'POLICE')),
  CONSTRAINT "data_request_kind_check" CHECK ("kind" in ('REPORT', 'CDR', 'SUBSCRIBER')),
  CONSTRAINT "data_request_agency_check" CHECK (char_length("agency_name") between 1 and 100),
  CONSTRAINT "data_request_legal_basis_check" CHECK (char_length("legal_basis") between 1 and 500),
  CONSTRAINT "data_request_purpose_check" CHECK (char_length("purpose") between 1 and 2000),
  CONSTRAINT "data_request_note_check" CHECK (char_length("note") <= 2000),
  CONSTRAINT "data_request_subjects_check" CHECK (jsonb_typeof("subjects") = 'array' and jsonb_array_length("subjects") between 1 and 100),
  CONSTRAINT "data_request_data_items_check" CHECK (jsonb_typeof("data_items") = 'array' and jsonb_array_length("data_items") between 1 and 5),
  CONSTRAINT "data_request_version_check" CHECK ("version" > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "data_request_requested_idempotency_uq" ON "data_request" USING btree ("requested_by", "idempotency_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "data_request_status_due_idx" ON "data_request" USING btree ("status", "due_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "data_request_due_idx" ON "data_request" USING btree ("due_at");
--> statement-breakpoint
CREATE TABLE "data_request_approval" (
  "id" uuid PRIMARY KEY,
  "request_id" uuid NOT NULL,
  "requester_id" uuid,
  "decider_id" uuid,
  "decision" text NOT NULL,
  "reason" text,
  "decided_at" timestamp with time zone NOT NULL,
  CONSTRAINT "data_request_approval_decision_check" CHECK ("decision" in ('APPROVED', 'REJECTED_REVISE', 'REJECTED_DECLINE', 'EXPIRED')),
  CONSTRAINT "data_request_approval_separation_check" CHECK ("decider_id" is null or "requester_id" is null or "decider_id" <> "requester_id"),
  CONSTRAINT "data_request_approval_reason_check" CHECK ("reason" is null or char_length("reason") between 1 and 2000)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "data_request_approval_request_idx" ON "data_request_approval" USING btree ("request_id", "decided_at");
--> statement-breakpoint
CREATE TABLE "provision_ledger" (
  "id" uuid PRIMARY KEY,
  "request_id" uuid NOT NULL,
  "submitted_at" timestamp with time zone NOT NULL,
  "recipient" text NOT NULL,
  "channel" text NOT NULL,
  "file_sha256" bytea NOT NULL,
  "retain_until" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL,
  CONSTRAINT "provision_ledger_recipient_check" CHECK (char_length("recipient") between 1 and 200),
  CONSTRAINT "provision_ledger_channel_check" CHECK (char_length("channel") between 1 and 200)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "provision_ledger_request_uq" ON "provision_ledger" USING btree ("request_id");
--> statement-breakpoint
CREATE TABLE "compliance_document" (
  "id" uuid PRIMARY KEY,
  "owner_kind" text NOT NULL,
  "owner_id" uuid NOT NULL,
  "kind" text NOT NULL,
  "media_type" text NOT NULL,
  "size_bytes" integer NOT NULL,
  "sha256" bytea NOT NULL,
  "scan_status" text DEFAULT 'PENDING' NOT NULL,
  "original_name" text NOT NULL,
  "object_key" text NOT NULL,
  "uploaded_by" text NOT NULL,
  "uploaded_at" timestamp with time zone NOT NULL,
  CONSTRAINT "compliance_document_owner_check" CHECK ("owner_kind" in ('NOTICE', 'DATA_REQUEST')),
  CONSTRAINT "compliance_document_kind_check" CHECK ("kind" in ('OFFICIAL_LETTER', 'COURT_WARRANT', 'SUBMISSION_FILE')),
  CONSTRAINT "compliance_document_media_check" CHECK ("media_type" in ('application/pdf', 'text/csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')),
  CONSTRAINT "compliance_document_scan_check" CHECK ("scan_status" in ('PENDING', 'CLEAN', 'THREAT')),
  CONSTRAINT "compliance_document_size_check" CHECK ("size_bytes" between 0 and 20971520),
  CONSTRAINT "compliance_document_name_check" CHECK (char_length("original_name") between 1 and 200)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "compliance_document_owner_idx" ON "compliance_document" USING btree ("owner_kind", "owner_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "compliance_document_scan_idx" ON "compliance_document" USING btree ("scan_status");
--> statement-breakpoint
CREATE TABLE "security_incident" (
  "id" uuid PRIMARY KEY,
  "created_by" text NOT NULL,
  "idempotency_key" uuid NOT NULL,
  "request_hash" text NOT NULL,
  "kind" text NOT NULL,
  "aware_at" timestamp with time zone NOT NULL,
  "affected_count" integer,
  "sensitive_or_unique" boolean NOT NULL,
  "external_access" boolean NOT NULL,
  "summary" text DEFAULT '' NOT NULL,
  "outage_started_at" timestamp with time zone,
  "outage_ended_at" timestamp with time zone,
  "decision" text,
  "decision_reason" text,
  "decided_by" uuid,
  "decided_at" timestamp with time zone,
  "decision_idempotency_key" uuid,
  "decision_request_hash" text,
  "status" text DEFAULT 'OPEN' NOT NULL,
  "closure_idempotency_key" uuid,
  "closure_request_hash" text,
  "closed_at" timestamp with time zone,
  "duties" jsonb NOT NULL,
  "version" integer DEFAULT 1 NOT NULL,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL,
  CONSTRAINT "security_incident_kind_check" CHECK ("kind" in ('INTRUSION', 'PERSONAL_DATA', 'PERSONAL_DATA_POSSIBLE')),
  CONSTRAINT "security_incident_status_check" CHECK ("status" in ('OPEN', 'CLOSED')),
  CONSTRAINT "security_incident_decision_check" CHECK ("decision" is null or "decision" in ('APPLICABLE', 'UNDECIDED', 'NOT_APPLICABLE')),
  CONSTRAINT "security_incident_summary_check" CHECK (char_length("summary") <= 2000),
  CONSTRAINT "security_incident_affected_check" CHECK ("affected_count" is null or "affected_count" >= 0),
  CONSTRAINT "security_incident_version_check" CHECK ("version" > 0),
  CONSTRAINT "security_incident_duties_check" CHECK (jsonb_typeof("duties") = 'array' and jsonb_array_length("duties") between 1 and 8),
  CONSTRAINT "security_incident_decision_pair_check" CHECK (("decision" is null and "decided_at" is null and "decided_by" is null) or ("decision" is not null and "decided_at" is not null and "decided_by" is not null)),
  CONSTRAINT "security_incident_closure_pair_check" CHECK (("status" = 'OPEN' and "closed_at" is null) or ("status" = 'CLOSED' and "closed_at" is not null))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "security_incident_created_idempotency_uq" ON "security_incident" USING btree ("created_by", "idempotency_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "security_incident_status_idx" ON "security_incident" USING btree ("status");
--> statement-breakpoint
CREATE TABLE "incident_filing" (
  "id" uuid PRIMARY KEY,
  "incident_id" uuid NOT NULL,
  "duty" text NOT NULL,
  "due_at" timestamp with time zone,
  "channel" text NOT NULL,
  "done_at" timestamp with time zone NOT NULL,
  "summary" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL,
  CONSTRAINT "incident_filing_duty_check" CHECK ("duty" in ('KISA_REPORT_24H', 'ADDITIONAL_24H', 'USER_NOTICE', 'RELIEF_14D', 'SUBJECT_NOTICE_72H', 'PIPC_REPORT_72H', 'POSSIBILITY_NOTICE_72H', 'NOT_LEAKED_NOTICE')),
  CONSTRAINT "incident_filing_channel_check" CHECK (char_length("channel") between 1 and 200),
  CONSTRAINT "incident_filing_summary_check" CHECK (char_length("summary") between 1 and 2000)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "incident_filing_incident_idx" ON "incident_filing" USING btree ("incident_id", "done_at");
--> statement-breakpoint
CREATE TABLE "access_review" (
  "id" uuid PRIMARY KEY,
  "period" text NOT NULL,
  "window_from" timestamp with time zone NOT NULL,
  "window_to" timestamp with time zone NOT NULL,
  "reviewer" uuid NOT NULL,
  "due_at" timestamp with time zone NOT NULL,
  "completed_at" timestamp with time zone,
  "version" integer DEFAULT 1 NOT NULL,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL,
  CONSTRAINT "access_review_period_check" CHECK ("period" ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  CONSTRAINT "access_review_version_check" CHECK ("version" > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "access_review_period_uq" ON "access_review" USING btree ("period");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "access_review_due_idx" ON "access_review" USING btree ("due_at");
--> statement-breakpoint
CREATE TABLE "access_finding" (
  "id" uuid PRIMARY KEY,
  "review_id" uuid NOT NULL,
  "rule" text NOT NULL,
  "subject_account_id" uuid NOT NULL,
  "detected_at" timestamp with time zone NOT NULL,
  "reason" text,
  "action" text,
  "self_review_demo" boolean DEFAULT false NOT NULL,
  "closed_by" uuid,
  "closed_at" timestamp with time zone,
  "version" integer DEFAULT 1 NOT NULL,
  "created_at" timestamp with time zone NOT NULL,
  "updated_at" timestamp with time zone NOT NULL,
  CONSTRAINT "access_finding_rule_check" CHECK ("rule" in ('REPEAT_DOWNLOAD', 'BULK_DOWNLOAD', 'OFF_HOURS', 'OUTSIDE_IP', 'OUT_OF_SCOPE', 'INV_CASE_VOLUME', 'INV_EXPORT_VOLUME', 'MANUAL_REVIEW')),
  CONSTRAINT "access_finding_action_check" CHECK ("action" is null or "action" in ('NONE', 'REPORTED', 'RECALLED', 'DELETED', 'ACCESS_REVOKED', 'INCIDENT')),
  CONSTRAINT "access_finding_reason_check" CHECK ("reason" is null or char_length("reason") between 1 and 2000),
  CONSTRAINT "access_finding_version_check" CHECK ("version" > 0)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "access_finding_review_idx" ON "access_finding" USING btree ("review_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "access_finding_subject_idx" ON "access_finding" USING btree ("subject_account_id", "closed_at");
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "data_request", "data_request_approval", "provision_ledger", "compliance_document", "security_incident", "incident_filing", "access_review", "access_finding" TO ops_app;
-- 0015의 ALTER DEFAULT PRIVILEGES가 새 표에 DELETE를 미리 준다. 법정 기록은 지우지 않으므로 되돌린다.
REVOKE DELETE ON "data_request", "data_request_approval", "provision_ledger", "compliance_document", "security_incident", "incident_filing", "access_review", "access_finding" FROM ops_app;
