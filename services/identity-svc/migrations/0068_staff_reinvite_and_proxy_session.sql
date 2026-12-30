-- peaket:no-transaction
-- 같은 회차에 다시 초대한 스태프를 받고, 책임자가 남의 기기를 대리로 켜도 본인 스캐너가 로그아웃되지 않게 한다(ADR-0686 결정 2·3).
-- 두 유일 제약을 살아 있는 행으로만 좁힌다. 옛 제약보다 느슨해 지금 행은 모두 새 제약도 만족한다. 새것을 만든 뒤 옛것을 지워 빈틈이 없다.
-- 끊겨 INVALID 인덱스가 남은 채 다시 돌면 IF NOT EXISTS가 그것을 건너뛰므로 먼저 지운다(docs/devops.md §7.2).
DROP INDEX CONCURRENTLY IF EXISTS "staff_assignment_event_account_assigned_key";
--> statement-breakpoint
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "staff_assignment_event_account_assigned_key" ON "staff_assignment" USING btree ("event_id","account_id") WHERE "staff_assignment"."status" = 'ASSIGNED';
--> statement-breakpoint
DROP INDEX CONCURRENTLY IF EXISTS "staff_assignment_event_account_key";
--> statement-breakpoint
DROP INDEX CONCURRENTLY IF EXISTS "scanner_session_account_own_active_key";
--> statement-breakpoint
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "scanner_session_account_own_active_key" ON "scanner_session" USING btree ("staff_account_id") WHERE "scanner_session"."terminated_at" is null and not "scanner_session"."proxy";
--> statement-breakpoint
DROP INDEX CONCURRENTLY IF EXISTS "scanner_session_account_active_key";
