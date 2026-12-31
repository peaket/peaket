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
-- 파티션을 붙이고 지우는 일은 표 주인의 함수 둘로만 한다(docs/data.md §2 '정비 역할의 파티션 함수', ADR-0458). 실행 권한은 정비 역할에만 있다.
-- PUBLIC은 마이그레이션이 이미 거뒀지만, 손으로 넓힌 권한을 다음 실행이 되돌리게 여기서도 거둔다.
REVOKE ALL ON FUNCTION public.peaket_partition_attach(text, date), public.peaket_partition_drop(text, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.peaket_partition_attach(text, date), public.peaket_partition_drop(text, date) TO "core_maintenance";
GRANT MAINTAIN ON "notification_delivery" TO "core_maintenance";
-- 보존이 끝난 신고·발송 기록을 지울 때 같은 트랜잭션에서 파기 기록 사건(audit.data-erased)을 적는다(ADR-0555). 지운 신고의 ID 읽기만 준다.
-- 정비 역할은 Outbox에 직접 넣지 못한다. 다른 사건을 지어내지 못하게 파기 기록만 적는 함수의 실행 권한만 준다.
REVOKE INSERT ON "outbox" FROM "core_maintenance";
REVOKE USAGE ON SEQUENCE "outbox_seq" FROM "core_maintenance";
REVOKE ALL ON FUNCTION public.peaket_erasure_record(uuid, jsonb, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.peaket_erasure_record(uuid, jsonb, jsonb) TO "core_maintenance";
GRANT SELECT ("id") ON "content_report" TO "core_maintenance";
-- 가린 조치 기록을 끝난 지 3년 뒤 지운다(0115, docs/data.md §2 '후기 파기'). 본문 지문은 읽지 못한다.
GRANT SELECT ("id", "review_id", "hidden_at"), DELETE ON "takedown_action" TO "core_maintenance";

-- 공연·회차·후기·검색 문서는 정비 역할이 통계만 모으고 지우지 않는다. 후기는 파기도 칸 고치기로 하고 행을 지우지 않는다(0022·0026, I-T83 ⑦⑧).
-- 발송 결과 사건은 받은 지 90일 뒤 지운다(docs/data.md §6). 결과의 내용은 읽지 않는다
GRANT SELECT ("provider", "provider_event_id", "received_at"), DELETE ON "notification_provider_event" TO "core_maintenance";
GRANT MAINTAIN ON "production" TO "core_maintenance";
GRANT MAINTAIN ON "event" TO "core_maintenance";
GRANT MAINTAIN ON "review" TO "core_maintenance";
GRANT MAINTAIN ON "search_document" TO "core_maintenance";
-- 정비 시간에 보관 기간이 지난 멱등 기록을 지운다(플랫폼 deleteExpiredIdempotencyRecords가 읽는 칸만 읽기). 행 보안 표라 24시간 지난 행만
-- 보이고 지워진다(정책은 마이그레이션 0083, ADR-0337 결정 3 보충, AZ-T17 ⑧). request_hash·result_ref·tenant_id는 읽지 못한다.
GRANT SELECT ("account_ref", "operation", "idempotency_key", "created_at"), DELETE ON "idempotency_record" TO "core_maintenance";
-- 다시 처리한 보류 행을 정비 시간에 지운다(docs/data.md §4의 15 'DB 권한'). 0022가 준 것과 같다.
GRANT SELECT ("reprocessed_at") ON "held_event" TO "core_maintenance";
GRANT DELETE ON "held_event" TO "core_maintenance";
-- 통계 스냅샷은 하루 한 번 넣고 90일 지난 행을 지운다(docs/data.md §2 '정비 역할이 도는 일과 권한'). 읽는 칸은 찍은 시각뿐이다.
GRANT SELECT ("taken_at"), INSERT, DELETE ON "stat_snapshot" TO "core_maintenance";

-- 부푼 인덱스 확인용 pgstattuple은 슈퍼유저만 설치할 수 있고 함수의 실행 권한도 슈퍼유저만 줄 수 있다.
-- 권한이 없으면(42501) 이 둘만 건너뛰고 알림을 남긴다. 다른 오류는 잡지 않는다(docs/devops.md §7.2 '도구 판정과 실행기 계약').
DO $$ BEGIN
  CREATE EXTENSION IF NOT EXISTS pgstattuple;
  GRANT EXECUTE ON FUNCTION pgstattuple(regclass) TO "core_maintenance";
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'pgstattuple 설치·실행 권한 주기를 건너뛴다: %', SQLERRM;
END $$;
