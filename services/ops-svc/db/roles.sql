-- ops-svc DB 역할(BAS-060, F-09-2). 공용 실행기가 드라이런이 아니면 매 실행 끝에 DDL 역할 연결로 다시 적용한다(scripts/migrate.mjs의 rolesFile).
-- 여러 번 적용해도 결과가 같아야 한다(역할은 없을 때만 만들고, 권한 주기·거두기는 되풀이해도 같다).
-- 앱 DML 역할 ops_app, Outbox 릴레이 ops_outbox_relay, 정비 ops_maintenance.
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ops_app') THEN CREATE ROLE "ops_app" NOLOGIN; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ops_outbox_relay') THEN CREATE ROLE "ops_outbox_relay" NOLOGIN; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ops_maintenance') THEN CREATE ROLE "ops_maintenance" NOLOGIN; END IF; END $$;

GRANT SELECT ON outbox TO "ops_outbox_relay";
GRANT UPDATE (sent_at) ON outbox TO "ops_outbox_relay";

-- 정비 역할은 파티션 부모 표의 통계를 다시 모은다(ANALYZE, docs/data.md §2 '파티션 표 규칙'). Outbox는 여섯 서비스 모두의 파티션 부모 표다.
GRANT MAINTAIN ON outbox TO "ops_maintenance";

GRANT MAINTAIN ON "cs_case" TO "ops_maintenance";
GRANT DELETE ON "cs_case" TO "ops_maintenance";
GRANT MAINTAIN ON "ops_alert" TO "ops_maintenance";
GRANT DELETE ON "ops_alert" TO "ops_maintenance";
-- 운영 명령 감사 기록·체인은 영구 보존하고 고치지 않는다(docs/data.md §5 '운영 명령 감사 기록'): 정비 역할은 통계만 모으고 지우지 못한다.
GRANT MAINTAIN ON "audit_chain" TO "ops_maintenance";
REVOKE DELETE, UPDATE, TRUNCATE ON "command_event", "command_approval", "audit_chain", "audit_chain_head", "audit_checkpoint" FROM "ops_maintenance";
GRANT MAINTAIN ON "held_event" TO "ops_maintenance";
GRANT SELECT ("reprocessed_at"), DELETE ON "held_event" TO "ops_maintenance";
-- 정비 시간에 보관 기간이 지난 멱등 기록을 지운다(docs/data.md §2 '서비스마다 둔 멱등 기록 표', 플랫폼 deleteExpiredIdempotencyRecords가 읽는 칸만 읽기).
GRANT SELECT ("account_ref", "operation", "idempotency_key", "created_at"), DELETE ON "idempotency_record" TO "ops_maintenance";

CREATE EXTENSION IF NOT EXISTS pgstattuple;
GRANT EXECUTE ON FUNCTION pgstattuple(regclass) TO "ops_maintenance";
