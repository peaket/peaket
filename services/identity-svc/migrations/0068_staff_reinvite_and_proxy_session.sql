-- 같은 회차에 다시 초대한 스태프를 받고, 책임자가 남의 기기를 대리로 켜도 본인 스캐너가 로그아웃되지 않게 한다(ADR-0686 결정 2·3).
-- 두 유일 제약을 살아 있는 행으로만 좁힌다. 옛 제약보다 느슨해 지금 행은 모두 새 제약도 만족한다.
-- 회차마다 많아야 수백 행인 표라 인덱스를 만드는 동안의 잠금이 짧다.
CREATE UNIQUE INDEX "staff_assignment_event_account_assigned_key" ON "staff_assignment" USING btree ("event_id","account_id") WHERE "staff_assignment"."status" = 'ASSIGNED';--> statement-breakpoint
DROP INDEX "staff_assignment_event_account_key";--> statement-breakpoint
CREATE UNIQUE INDEX "scanner_session_account_own_active_key" ON "scanner_session" USING btree ("staff_account_id") WHERE "scanner_session"."terminated_at" is null and not "scanner_session"."proxy";--> statement-breakpoint
DROP INDEX "scanner_session_account_active_key";
