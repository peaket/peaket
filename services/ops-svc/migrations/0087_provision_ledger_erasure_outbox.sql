-- 기관 제공 대장의 파기(0086)가 같은 트랜잭션에서 파기 기록을 Outbox에 적는다(ADR-0555 결정 2, V-T32, CLEANUP-ops-5-2026-12-25).
-- 파기 역할에는 넣기만 준다. Outbox의 다른 사건을 읽거나 고치거나 지우지 못한다.
GRANT INSERT ON "outbox" TO ops_audit_purge;
--> statement-breakpoint
GRANT USAGE ON SEQUENCE "outbox_seq" TO ops_audit_purge;
