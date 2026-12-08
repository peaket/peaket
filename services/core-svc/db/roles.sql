-- core-svc DB 역할(BAS-060, F-09-2). 공용 실행기가 드라이런이 아니면 매 실행 끝에 DDL 역할 연결로 다시 적용한다(scripts/migrate.mjs의 rolesFile).
-- 여러 번 적용해도 결과가 같아야 한다(역할은 없을 때만 만들고, 권한 주기·거두기는 되풀이해도 같다).
-- 앱 DML 역할 core_app, Outbox 릴레이 core_outbox_relay, 정비 core_maintenance.
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'core_app') THEN CREATE ROLE "core_app" NOLOGIN; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'core_outbox_relay') THEN CREATE ROLE "core_outbox_relay" NOLOGIN; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'core_maintenance') THEN CREATE ROLE "core_maintenance" NOLOGIN; END IF; END $$;

GRANT SELECT ON outbox TO "core_outbox_relay";
GRANT UPDATE (sent_at) ON outbox TO "core_outbox_relay";

-- 정비 역할은 파티션 부모 표의 통계를 다시 모은다(ANALYZE, docs/data.md §2 '파티션 표 규칙'). Outbox는 여섯 서비스 모두의 파티션 부모 표다.
GRANT MAINTAIN ON outbox TO "core_maintenance";
GRANT MAINTAIN ON "notification_delivery" TO "core_maintenance";

-- 공연·회차·후기·검색 문서는 정비 역할이 통계만 모으고 지우지 않는다. 후기는 파기도 칸 고치기로 하고 행을 지우지 않는다(0022·0026, I-T83 ⑦⑧).
GRANT MAINTAIN ON "production" TO "core_maintenance";
GRANT MAINTAIN ON "event" TO "core_maintenance";
GRANT MAINTAIN ON "review" TO "core_maintenance";
GRANT MAINTAIN ON "search_document" TO "core_maintenance";
-- 멱등 기록 idempotency_record는 정비 역할에 권한을 주지 않는다: 행 보안 표라 정비 연결은 표 소유자로 지운다(ADR-0337 결정 3, AZ-T17 ⑧).
-- 다시 처리한 보류 행을 정비 시간에 지운다(docs/data.md §4의 15 'DB 권한'). 0022가 준 것과 같다.
GRANT SELECT ("reprocessed_at") ON "held_event" TO "core_maintenance";
GRANT DELETE ON "held_event" TO "core_maintenance";

CREATE EXTENSION IF NOT EXISTS pgstattuple;
GRANT EXECUTE ON FUNCTION pgstattuple(regclass) TO "core_maintenance";
