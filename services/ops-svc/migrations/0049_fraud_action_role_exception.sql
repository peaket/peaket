-- F-04-13 역할 예외(동결 로컬, LCH-270·LCH-280).
-- 0037은 이미 적용된 마이그레이션이라 내용을 고치지 않는다(적용 이력과 새 DB의 이력이 갈라지지 않게).
-- 0015의 ALTER DEFAULT PRIVILEGES가 새 표에 SELECT·INSERT·UPDATE·DELETE를 미리 준다.
-- 승인 요약 첫 열람(approval_summary_view)과 이용 제한(booking_restriction)은 감사·법정 기록이라
-- 고치기·지우기를 주지 않는다. approval_summary_view는 처음 한 번만 넣고(ON CONFLICT DO NOTHING) 다시 쓰지 않는다.
-- 정본: docs/data.md approval_summary_view·booking_restriction, docs/features/forensic-replay.md §6.7.5.
REVOKE UPDATE, DELETE ON approval_summary_view FROM ops_app;
--> statement-breakpoint
REVOKE DELETE ON booking_restriction FROM ops_app;
