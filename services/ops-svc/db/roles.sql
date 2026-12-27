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
-- 파티션을 붙이고 지우는 일은 표 주인의 함수 둘로만 한다(docs/data.md §2 '정비 역할의 파티션 함수', ADR-0458). 실행 권한은 정비 역할에만 있다.
-- PUBLIC은 마이그레이션이 이미 거뒀지만, 손으로 넓힌 권한을 다음 실행이 되돌리게 여기서도 거둔다.
REVOKE ALL ON FUNCTION public.peaket_partition_attach(text, date), public.peaket_partition_drop(text, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.peaket_partition_attach(text, date), public.peaket_partition_drop(text, date) TO "ops_maintenance";

GRANT MAINTAIN ON "cs_case" TO "ops_maintenance";
GRANT DELETE ON "cs_case" TO "ops_maintenance";
GRANT MAINTAIN ON "ops_alert" TO "ops_maintenance";
GRANT DELETE ON "ops_alert" TO "ops_maintenance";
-- 운영 명령 감사 기록·체인은 영구 보존하고 고치지 않는다(docs/data.md §5 '운영 명령 감사 기록'): 정비 역할은 통계만 모으고 지우지 못한다.
GRANT MAINTAIN ON "audit_chain" TO "ops_maintenance";
REVOKE DELETE, UPDATE, TRUNCATE ON "command_event", "command_approval", "audit_chain", "audit_chain_head", "audit_checkpoint" FROM "ops_maintenance";
GRANT MAINTAIN ON "held_event" TO "ops_maintenance";
GRANT SELECT ("reprocessed_at"), DELETE ON "held_event" TO "ops_maintenance";
-- 경보 기록 표는 13개월 [가정] 위생 보존이라 정비 역할이 received_at이 지난 행을 지운다(F-01-11-close, docs/data.md ops_alert_record).
-- 경계 판정은 received_at이라 그 칸과 지우기용 id, 지우기 조건에 쓰는 alert_id만 읽는다(제목·회차·주소는 읽지 않는다).
-- 0015의 ALTER DEFAULT PRIVILEGES가 새 표에 앱 DELETE를 주므로 앱 역할(ops_app)에서는 이 표의 DELETE·TRUNCATE를 거둔다(앱은 넣기·고치기·풀기만 한다).
GRANT MAINTAIN ON "ops_alert_record" TO "ops_maintenance";
GRANT SELECT ("id", "alert_id", "received_at"), DELETE ON "ops_alert_record" TO "ops_maintenance";
-- 지울 행을 `select id ... for update`로 고르므로 칸 하나의 UPDATE 권한이 있어야 한다. 다른 칸은 고치지 못한다.
GRANT UPDATE ("id") ON "ops_alert_record" TO "ops_maintenance";
REVOKE DELETE, TRUNCATE ON "ops_alert_record" FROM "ops_app";
-- 파기 기록의 대상 ID는 40일 [가정] 뒤 비운다(ADR-0555). 비울 행을 고르려고 refs를 읽지만 행은 지우지 못한다: 종류·건수·시각은 남는다.
GRANT SELECT ("erased_at", "refs"), UPDATE ("refs") ON "erasure_record" TO "ops_maintenance";
-- 부정 예매 사건은 함수 둘로만 지우고, 예매 제한과 보낼 사본은 기한을 보는 칸만 읽어 지운다(0091, docs/data.md §6). 지운 것은 함수로 파기 기록만 적는다.
REVOKE ALL ON FUNCTION public.peaket_fraud_case_purgeable(uuid), public.peaket_fraud_case_due(integer), public.peaket_fraud_case_purge(uuid[]), public.peaket_erasure_record(uuid, jsonb, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.peaket_fraud_case_due(integer), public.peaket_fraud_case_purge(uuid[]), public.peaket_erasure_record(uuid, jsonb, jsonb) TO "ops_maintenance";
GRANT SELECT ("id", "account_id", "fraud_case_id", "ends_at", "ended_at", "account_withdrawn_at"), DELETE ON "booking_restriction" TO "ops_maintenance";
GRANT SELECT ("account_id", "restriction_id", "state"), DELETE ON "booking_restriction_dispatch" TO "ops_maintenance";
GRANT SELECT ("case_id", "status") ON "evidence_bundle" TO "ops_maintenance";
-- 증거 묶음의 내보내기 기록과 관리 연속성 기록은 앱이 넣고 읽기만 한다(0113). 지우기는 위 사건 파기 함수만 한다.
REVOKE UPDATE, DELETE, TRUNCATE ON "evidence_custody_log", "evidence_export" FROM "ops_app";
REVOKE DELETE, TRUNCATE ON "evidence_bundle" FROM "ops_app";
REVOKE SELECT, UPDATE, DELETE, TRUNCATE ON "erasure_record", "erasure_reapply_run" FROM "ops_app";
GRANT SELECT ("event_key") ON "erasure_record" TO "ops_app";
-- 정비 시간에 보관 기간이 지난 멱등 기록을 지운다(docs/data.md §2 '서비스마다 둔 멱등 기록 표', 플랫폼 deleteExpiredIdempotencyRecords가 읽는 칸만 읽기).
GRANT SELECT ("account_ref", "operation", "idempotency_key", "created_at"), DELETE ON "idempotency_record" TO "ops_maintenance";

-- 부푼 인덱스 확인용 pgstattuple은 슈퍼유저만 설치할 수 있고 함수의 실행 권한도 슈퍼유저만 줄 수 있다.
-- 권한이 없으면(42501) 이 둘만 건너뛰고 알림을 남긴다. 다른 오류는 잡지 않는다(docs/devops.md §7.2 '도구 판정과 실행기 계약').
DO $$ BEGIN
  CREATE EXTENSION IF NOT EXISTS pgstattuple;
  GRANT EXECUTE ON FUNCTION pgstattuple(regclass) TO "ops_maintenance";
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'pgstattuple 설치·실행 권한 주기를 건너뛴다: %', SQLERRM;
END $$;
