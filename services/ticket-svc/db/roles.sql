-- ticket-svc DB 역할(BAS-060, F-09-2). 공용 실행기가 드라이런이 아니면 매 실행 끝에 DDL 역할 연결로 다시 적용한다(scripts/migrate.mjs의 rolesFile).
-- 여러 번 적용해도 결과가 같아야 한다(역할은 없을 때만 만들고, 권한 주기·거두기는 되풀이해도 같다).
-- 앱 DML 역할 ticket_app, Outbox 릴레이 ticket_outbox_relay, 정비 ticket_maintenance.
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ticket_app') THEN CREATE ROLE "ticket_app" NOLOGIN; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ticket_outbox_relay') THEN CREATE ROLE "ticket_outbox_relay" NOLOGIN; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ticket_maintenance') THEN CREATE ROLE "ticket_maintenance" NOLOGIN; END IF; END $$;

-- Outbox는 0023이 만들었다.
GRANT SELECT ON outbox TO "ticket_outbox_relay";
GRANT UPDATE (sent_at) ON outbox TO "ticket_outbox_relay";

-- 정비 역할은 파티션 부모 표의 통계를 다시 모은다(ANALYZE, docs/data.md §2 '파티션 표 규칙'). Outbox는 여섯 서비스 모두의 파티션 부모 표다.
GRANT MAINTAIN ON outbox TO "ticket_maintenance";

GRANT MAINTAIN ON "ticket" TO "ticket_maintenance";
GRANT DELETE ON "ticket" TO "ticket_maintenance";
GRANT MAINTAIN ON "scan_event" TO "ticket_maintenance";
GRANT DELETE ON "scan_event" TO "ticket_maintenance";
GRANT MAINTAIN ON "scanner_change" TO "ticket_maintenance";
GRANT DELETE ON "scanner_change" TO "ticket_maintenance";

CREATE EXTENSION IF NOT EXISTS pgstattuple;
GRANT EXECUTE ON FUNCTION pgstattuple(regclass) TO "ticket_maintenance";
