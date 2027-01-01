-- purchase-svc DB 역할(BAS-060, F-09-2). 공용 실행기가 드라이런이 아니면 매 실행 끝에 DDL 역할 연결로 다시 적용한다(scripts/migrate.mjs의 rolesFile).
-- 여러 번 적용해도 결과가 같아야 한다(역할은 없을 때만 만들고, 권한 주기·거두기는 되풀이해도 같다).
-- 앱 DML 역할 purchase_app, Outbox 릴레이 purchase_outbox_relay, 정비 purchase_maintenance.
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'purchase_app') THEN CREATE ROLE "purchase_app" NOLOGIN; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'purchase_outbox_relay') THEN CREATE ROLE "purchase_outbox_relay" NOLOGIN; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'purchase_maintenance') THEN CREATE ROLE "purchase_maintenance" NOLOGIN; END IF; END $$;

-- 앱 역할의 표 권한(docs/data.md §2 '앱 역할의 표 권한'). 새 표는 여기나 '앱이 쓰지 않는 표'에 적는다(tools/ci/app-role-grants.mjs가 본다).
DO $$ BEGIN  -- 손으로 넓힌 권한과 이제 쓰지 않는 권한을 거둔다. 앱 역할이 표 주인인 데모에서는 거두지 않는다
  IF NOT pg_has_role('purchase_app', (SELECT relowner FROM pg_class WHERE oid = 'public.outbox'::regclass), 'USAGE') THEN
    REVOKE ALL ON ALL TABLES IN SCHEMA public FROM "purchase_app";
  END IF;
END $$;
GRANT SELECT, INSERT, UPDATE ON "approval_refund" TO "purchase_app";
GRANT SELECT, INSERT, UPDATE ON "booking_no_sequence" TO "purchase_app";
GRANT SELECT, INSERT, UPDATE ON "charged_closed_order_case" TO "purchase_app";
GRANT SELECT, INSERT, UPDATE ON "compensation" TO "purchase_app";
GRANT SELECT, INSERT, UPDATE ON "event_cancellation_request" TO "purchase_app";
GRANT SELECT, INSERT ON "event_refund_attempt" TO "purchase_app";
GRANT SELECT, INSERT, UPDATE ON "event_refund_hold" TO "purchase_app";
GRANT SELECT, INSERT, UPDATE ON "event_refund_item" TO "purchase_app";
GRANT SELECT, INSERT, UPDATE ON "event_sale" TO "purchase_app";
GRANT SELECT, INSERT ON "fraud_cancellation_request" TO "purchase_app";
GRANT SELECT, INSERT, UPDATE ON "fraud_cancellation_ticket" TO "purchase_app";
GRANT SELECT, INSERT, UPDATE ON "held_event" TO "purchase_app";
GRANT SELECT, INSERT, UPDATE ON "invitation" TO "purchase_app";
GRANT SELECT, INSERT, UPDATE ON "merged_account" TO "purchase_app";
GRANT SELECT, INSERT, UPDATE ON "order_cancellation" TO "purchase_app";
GRANT SELECT, INSERT ON "order_cancellation_refund_op" TO "purchase_app";
GRANT SELECT, INSERT, UPDATE ON "order_compensation" TO "purchase_app";
GRANT SELECT, INSERT ON "order_event" TO "purchase_app";
GRANT SELECT, INSERT, UPDATE ON "order_idempotency" TO "purchase_app";
GRANT SELECT, INSERT, UPDATE ON "order_item" TO "purchase_app";
GRANT SELECT, INSERT, UPDATE, DELETE ON "order_saga_job" TO "purchase_app";
GRANT INSERT ON "outbox" TO "purchase_app";
GRANT SELECT, INSERT, UPDATE ON "payment_attempt" TO "purchase_app";
GRANT SELECT, INSERT, UPDATE ON "priority_grant" TO "purchase_app";
GRANT SELECT, INSERT, UPDATE ON "purchase_order" TO "purchase_app";
GRANT SELECT, INSERT, UPDATE ON "purchase_quota" TO "purchase_app";
GRANT SELECT, INSERT, UPDATE ON "sale_control" TO "purchase_app";
GRANT SELECT, INSERT, UPDATE, DELETE ON "seat_hold" TO "purchase_app";
GRANT SELECT, INSERT, UPDATE ON "seat_rebuild" TO "purchase_app";
GRANT SELECT, INSERT, UPDATE ON "seat_reservation" TO "purchase_app";
GRANT SELECT ("event_id", "occurred_at", "kind", "reservation_ids"), INSERT ON "seat_reservation_event" TO "purchase_app"; -- 바뀐 기록이라 고치거나 지우지 못한다(ADR-0711). 등급별 매진 시각을 낼 네 칸만 읽고, 한 사람과 까닭은 읽지 못한다(ADR-0720)
GRANT SELECT, INSERT, UPDATE, DELETE ON "seat_sale" TO "purchase_app";
GRANT SELECT, INSERT, UPDATE, DELETE ON "ticket_issue_job" TO "purchase_app";
GRANT SELECT, INSERT, UPDATE, DELETE ON "ticket_void_job" TO "purchase_app";
GRANT SELECT, INSERT, UPDATE ("delete_at"), DELETE ON "withdrawn_buyer" TO "purchase_app";
GRANT SELECT, INSERT, UPDATE ON "walkup_sale" TO "purchase_app";
GRANT INSERT ON "walkup_sale_event" TO "purchase_app"; -- 감사 기록이라 앱은 넣기만 한다(ADR-0648)
GRANT SELECT, INSERT, UPDATE ON "walkup_sale_item" TO "purchase_app";
GRANT SELECT, INSERT, UPDATE ON "walkup_window" TO "purchase_app";
GRANT USAGE ON SEQUENCE "outbox_seq" TO "purchase_app";
-- 앱이 쓰지 않는 표: peaket_migration(마이그레이션 실행기), stat_snapshot(정비 역할만 통계 스냅샷을 넣고 지운다)

-- 보존 전용 스키마: 앱은 넣고 기한 뒤 지우기만 한다. 옮긴 이름·연락처는 읽지 못한다(docs/data.md §6).
-- 수사기관 자료 추출만 그 트랜잭션에서 읽는 역할로 바꾼다(SET LOCAL ROLE). 물려받지 않으므로 다른 질의는 읽지 못한다.
GRANT USAGE ON SCHEMA "retention" TO "purchase_app";
GRANT SELECT ("order_id", "delete_at"), INSERT, DELETE ON "retention"."order_buyer" TO "purchase_app"; -- 까닭: 넣기·지우기 문장은 packages/platform/src/erasure.ts의 order-buyer 대상에 있다
GRANT SELECT, INSERT, DELETE ON "retention"."withdrawn_account" TO "purchase_app";
GRANT SELECT, INSERT, UPDATE ("reason"), DELETE ON "retention"."order_hold" TO "purchase_app"; -- 관제가 보전 표시를 걸고 푼다(ADR-0586)
-- 앱 역할이 표 주인인 데모는 주인이라 이미 읽을 수 있다. 읽는 역할을 만든 이가 아니면 줄 수 없으므로 그때만 건너뛴다.
DO $$ BEGIN
  GRANT "purchase_retention_reader" TO "purchase_app" WITH INHERIT FALSE, SET TRUE;
EXCEPTION WHEN insufficient_privilege THEN
  IF NOT pg_has_role('purchase_app', (SELECT relowner FROM pg_class WHERE oid = 'public.outbox'::regclass), 'USAGE') THEN RAISE; END IF;
  RAISE NOTICE '보존 읽기 역할 주기를 건너뛴다: %', SQLERRM;
END $$;

GRANT SELECT ON outbox TO "purchase_outbox_relay";
GRANT UPDATE (sent_at) ON outbox TO "purchase_outbox_relay";
REVOKE UPDATE, DELETE ON order_event FROM "purchase_app";

-- 정비 역할은 파티션 부모 표의 통계를 다시 모은다(ANALYZE, docs/data.md §2 '파티션 표 규칙'). Outbox는 여섯 서비스 모두의 파티션 부모 표다.
GRANT MAINTAIN ON outbox TO "purchase_maintenance";
-- 파티션을 붙이고 지우는 일은 표 주인의 함수 둘로만 한다(docs/data.md §2 '정비 역할의 파티션 함수', ADR-0458). 실행 권한은 정비 역할에만 있다.
-- PUBLIC은 마이그레이션이 이미 거뒀지만, 손으로 넓힌 권한을 다음 실행이 되돌리게 여기서도 거둔다.
REVOKE ALL ON FUNCTION public.peaket_partition_attach(text, date), public.peaket_partition_drop(text, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.peaket_partition_attach(text, date), public.peaket_partition_drop(text, date) TO "purchase_maintenance";

GRANT MAINTAIN ON "purchase_order" TO "purchase_maintenance";
GRANT DELETE ON "purchase_order" TO "purchase_maintenance";
GRANT MAINTAIN ON "order_event" TO "purchase_maintenance";
GRANT DELETE ON "order_event" TO "purchase_maintenance";
-- 매일 이력 검사(order-history-check)가 읽는 칸만 연다. 예매자 이름·전화번호·계정 칸은 열지 않는다.
GRANT SELECT ("order_id", "occurred_at", "seq", "to_status") ON "order_event" TO "purchase_maintenance";
GRANT SELECT ("id", "status", "event_seq") ON "purchase_order" TO "purchase_maintenance";
GRANT MAINTAIN ON "seat_hold" TO "purchase_maintenance";
GRANT DELETE ON "seat_hold" TO "purchase_maintenance";
GRANT MAINTAIN ON "held_event" TO "purchase_maintenance";
GRANT SELECT ("reprocessed_at"), DELETE ON "held_event" TO "purchase_maintenance";
-- 정비 시간에 보관 기간이 지난 멱등 기록을 지운다(docs/data.md §2 '서비스마다 둔 멱등 기록 표', 플랫폼 deleteExpiredIdempotencyRecords가 읽는 칸만 읽기).
GRANT SELECT ("account_ref", "operation", "idempotency_key", "created_at"), DELETE ON "order_idempotency" TO "purchase_maintenance";
-- 통계 스냅샷은 하루 한 번 넣고 90일 지난 행을 지운다(docs/data.md §2 '정비 역할이 도는 일과 권한'). 읽는 칸은 찍은 시각뿐이다.
GRANT SELECT ("taken_at"), INSERT, DELETE ON "stat_snapshot" TO "purchase_maintenance";
-- 매표소 기록의 직원 계정 ID 비우기(회차 종료 뒤 1년, ADR-0719 결정 6). 비울 회차는 함수가 정하고, 정비 역할은 그 칸을 읽거나 바로 고치지 못한다
REVOKE ALL ON FUNCTION public.peaket_box_office_staff_due(), public.peaket_box_office_staff_clear(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.peaket_box_office_staff_due(), public.peaket_box_office_staff_clear(uuid[]) TO "purchase_maintenance";
REVOKE ALL ON FUNCTION public.peaket_erasure_record(uuid, jsonb, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.peaket_erasure_record(uuid, jsonb, jsonb) TO "purchase_maintenance";

-- 부푼 인덱스 확인용 pgstattuple은 슈퍼유저만 설치할 수 있고 함수의 실행 권한도 슈퍼유저만 줄 수 있다.
-- 권한이 없으면(42501) 이 둘만 건너뛰고 알림을 남긴다. 다른 오류는 잡지 않는다(docs/devops.md §7.2 '도구 판정과 실행기 계약').
DO $$ BEGIN
  CREATE EXTENSION IF NOT EXISTS pgstattuple;
  GRANT EXECUTE ON FUNCTION pgstattuple(regclass) TO "purchase_maintenance";
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'pgstattuple 설치·실행 권한 주기를 건너뛴다: %', SQLERRM;
END $$;
