-- peaket:no-transaction
-- 파트너사 화면의 [공연정보 전송] 탭(SCR-065, FR-054, ADR-0679): 관제 역할이 전송 기록을 읽고, 회차별로 찾는 인덱스를 둔다.
-- 기본 키는 (보고 날짜, 회차)라 파트너사 하나의 회차만 찾을 수 없다. 관제는 읽기만 한다(쓰기는 정비 역할 하나, ADR-0433 결정 4).
-- 끊겨 INVALID 인덱스가 남은 채 다시 돌면 IF NOT EXISTS가 그것을 건너뛰므로 먼저 지운다(docs/devops.md §7.2).
GRANT SELECT ON "kopis_report" TO core_ops;
--> statement-breakpoint
DROP INDEX CONCURRENTLY IF EXISTS "kopis_report_event_idx";
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "kopis_report_event_idx" ON "kopis_report" USING btree ("event_id", "report_date" DESC);
