-- identity-svc DB 역할(BAS-060, F-09-2). 공용 실행기가 드라이런이 아니면 매 실행 끝에 DDL 역할 연결로 다시 적용한다(scripts/migrate.mjs의 rolesFile).
-- 여러 번 적용해도 결과가 같아야 한다(역할은 없을 때만 만들고, 권한 주기·거두기는 되풀이해도 같다).
-- 앱 DML 역할 identity_app, Outbox 릴레이 identity_outbox_relay, 정비 identity_maintenance.
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'identity_app') THEN CREATE ROLE "identity_app" NOLOGIN; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'identity_outbox_relay') THEN CREATE ROLE "identity_outbox_relay" NOLOGIN; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'identity_maintenance') THEN CREATE ROLE "identity_maintenance" NOLOGIN; END IF; END $$;

GRANT SELECT ON outbox TO "identity_outbox_relay";
GRANT UPDATE (sent_at) ON outbox TO "identity_outbox_relay";

-- 정비 역할은 파티션 부모 표의 통계를 다시 모은다(ANALYZE, docs/data.md §2 '파티션 표 규칙'). Outbox는 여섯 서비스 모두의 파티션 부모 표다.
GRANT MAINTAIN ON outbox TO "identity_maintenance";
-- 파티션을 붙이고 지우는 일은 표 주인의 함수 둘로만 한다(docs/data.md §2 '정비 역할의 파티션 함수', ADR-0458). 실행 권한은 정비 역할에만 있다.
-- PUBLIC은 마이그레이션이 이미 거뒀지만, 손으로 넓힌 권한을 다음 실행이 되돌리게 여기서도 거둔다.
REVOKE ALL ON FUNCTION public.peaket_partition_attach(text, date), public.peaket_partition_drop(text, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.peaket_partition_attach(text, date), public.peaket_partition_drop(text, date) TO "identity_maintenance";

GRANT MAINTAIN ON "session" TO "identity_maintenance";
GRANT DELETE ON "session" TO "identity_maintenance";
GRANT MAINTAIN ON "refresh_token_hash" TO "identity_maintenance";
GRANT DELETE ON "refresh_token_hash" TO "identity_maintenance";
GRANT MAINTAIN ON "session_create_key" TO "identity_maintenance";
GRANT DELETE ON "session_create_key" TO "identity_maintenance";
GRANT MAINTAIN ON "verification_attempt" TO "identity_maintenance";
GRANT DELETE ON "verification_attempt" TO "identity_maintenance";

-- 부푼 인덱스 확인용 pgstattuple은 슈퍼유저만 설치할 수 있고 함수의 실행 권한도 슈퍼유저만 줄 수 있다.
-- 권한이 없으면(42501) 이 둘만 건너뛰고 알림을 남긴다. 다른 오류는 잡지 않는다(docs/devops.md §7.2 '도구 판정과 실행기 계약').
DO $$ BEGIN
  CREATE EXTENSION IF NOT EXISTS pgstattuple;
  GRANT EXECUTE ON FUNCTION pgstattuple(regclass) TO "identity_maintenance";
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'pgstattuple 설치·실행 권한 주기를 건너뛴다: %', SQLERRM;
END $$;
