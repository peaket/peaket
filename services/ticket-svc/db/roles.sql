-- ticket-svc DB 역할(BAS-060, F-09-2). 공용 실행기가 드라이런이 아니면 매 실행 끝에 DDL 역할 연결로 다시 적용한다(scripts/migrate.mjs의 rolesFile).
-- 여러 번 적용해도 결과가 같아야 한다(역할은 없을 때만 만들고, 권한 주기·거두기는 되풀이해도 같다).
-- 앱 DML 역할 ticket_app, Outbox 릴레이 ticket_outbox_relay, 정비 ticket_maintenance.
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ticket_app') THEN CREATE ROLE "ticket_app" NOLOGIN; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ticket_outbox_relay') THEN CREATE ROLE "ticket_outbox_relay" NOLOGIN; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ticket_maintenance') THEN CREATE ROLE "ticket_maintenance" NOLOGIN; END IF; END $$;

-- 앱 역할의 표 권한(docs/data.md §2 '앱 역할의 표 권한'). 새 표는 여기나 '앱이 쓰지 않는 표'에 적는다(tools/ci/app-role-grants.mjs가 본다).
DO $$ BEGIN  -- 손으로 넓힌 권한과 이제 쓰지 않는 권한을 거둔다. 앱 역할이 표 주인인 데모에서는 거두지 않는다
  IF NOT pg_has_role('ticket_app', (SELECT relowner FROM pg_class WHERE oid = 'public.outbox'::regclass), 'USAGE') THEN
    REVOKE ALL ON ALL TABLES IN SCHEMA public FROM "ticket_app";
  END IF;
END $$;
GRANT SELECT, INSERT, UPDATE ON "booth_authorization" TO "ticket_app";
GRANT SELECT, INSERT, UPDATE, DELETE ON "account_admission_device" TO "ticket_app";
GRANT SELECT, INSERT, UPDATE ON "device_key" TO "ticket_app";
GRANT SELECT, INSERT, UPDATE, DELETE ON "device_key_notice" TO "ticket_app";
GRANT SELECT, INSERT, UPDATE ON "entry_close" TO "ticket_app";
GRANT SELECT, INSERT, UPDATE ("reason"), DELETE ON "entry_record_hold" TO "ticket_app"; -- 까닭: 관제가 회차의 보전 표시를 걸고 푼다(ADR-0586)
GRANT SELECT, INSERT, UPDATE ON "event_entry_time" TO "ticket_app";
GRANT SELECT, INSERT, UPDATE ON "fraud_transfer_lock" TO "ticket_app";
GRANT SELECT, INSERT, UPDATE ON "gate_flag" TO "ticket_app";
GRANT SELECT, INSERT ON "gate_flag_scan" TO "ticket_app";
GRANT INSERT ON "outbox" TO "ticket_app";
GRANT INSERT ON "paper_exchange_log" TO "ticket_app";
GRANT SELECT, INSERT, UPDATE ON "scan_event" TO "ticket_app";
GRANT SELECT, INSERT ON "scanner_change" TO "ticket_app";
GRANT SELECT, INSERT, UPDATE ON "scanner_device" TO "ticket_app";
GRANT SELECT, INSERT ON "scanner_device_command" TO "ticket_app";
GRANT SELECT, INSERT, UPDATE ON "scanner_event_policy" TO "ticket_app";
GRANT SELECT, INSERT, UPDATE, DELETE ON "scanner_placement" TO "ticket_app"; -- 까닭: 파트너가 잘못 배치한 기기를 회차에서 뺀다
GRANT SELECT, INSERT, UPDATE ON "scanner_queue_report" TO "ticket_app";
GRANT SELECT, INSERT, UPDATE ON "scanner_readiness" TO "ticket_app";
GRANT SELECT, INSERT, UPDATE ON "scanner_seq" TO "ticket_app";
GRANT SELECT, INSERT, UPDATE ON "scanner_unreported_case" TO "ticket_app";
GRANT SELECT, INSERT, UPDATE ON "ticket" TO "ticket_app";
GRANT SELECT, INSERT ON "ticket_cancellation" TO "ticket_app";
GRANT SELECT, INSERT, UPDATE, DELETE ON "ticket_event_start" TO "ticket_app"; -- 까닭: ticket 트리거 ticket_event_start_sync가 넣기·고치기·지우기
GRANT SELECT, INSERT ON "ticket_issue" TO "ticket_app";
GRANT SELECT, INSERT, UPDATE ON "ticket_issue_guard" TO "ticket_app";
GRANT SELECT, INSERT ON "ticket_operator_cancellation" TO "ticket_app";
GRANT SELECT, INSERT ON "ticket_return" TO "ticket_app";
GRANT SELECT, INSERT, UPDATE, DELETE ON "transfer_notice" TO "ticket_app";
GRANT SELECT, INSERT, UPDATE ON "transfer_offer" TO "ticket_app";
GRANT SELECT, INSERT, UPDATE ON "transfer_recipient_lookup" TO "ticket_app";
GRANT SELECT, INSERT ON "transfer_reclaim" TO "ticket_app";
GRANT SELECT, INSERT, DELETE ON "transfer_withdrawal_run" TO "ticket_app";
GRANT USAGE ON SEQUENCE "outbox_seq" TO "ticket_app";
-- 앱이 쓰지 않는 표: peaket_migration(마이그레이션 실행기)

-- Outbox는 0023이 만들었다.
GRANT SELECT ON outbox TO "ticket_outbox_relay";
GRANT UPDATE (sent_at) ON outbox TO "ticket_outbox_relay";

-- 정비 역할은 파티션 부모 표의 통계를 다시 모은다(ANALYZE, docs/data.md §2 '파티션 표 규칙'). Outbox는 여섯 서비스 모두의 파티션 부모 표다.
GRANT MAINTAIN ON outbox TO "ticket_maintenance";
-- 파티션을 붙이고 지우는 일은 표 주인의 함수 둘로만 한다(docs/data.md §2 '정비 역할의 파티션 함수', ADR-0458). 실행 권한은 정비 역할에만 있다.
-- PUBLIC은 마이그레이션이 이미 거뒀지만, 손으로 넓힌 권한을 다음 실행이 되돌리게 여기서도 거둔다.
REVOKE ALL ON FUNCTION public.peaket_partition_attach(text, date), public.peaket_partition_drop(text, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.peaket_partition_attach(text, date), public.peaket_partition_drop(text, date) TO "ticket_maintenance";

GRANT MAINTAIN ON "ticket" TO "ticket_maintenance";
GRANT DELETE ON "ticket" TO "ticket_maintenance";
GRANT MAINTAIN ON "scan_event" TO "ticket_maintenance";
GRANT DELETE ON "scan_event" TO "ticket_maintenance";
GRANT MAINTAIN ON "scanner_change" TO "ticket_maintenance";
GRANT DELETE ON "scanner_change" TO "ticket_maintenance";
-- 입장 기록의 달 파티션(ADR-0588). 지울 회차는 함수가 정하고, 정비 역할은 회차 ID 밖의 칸을 읽지 못한다
GRANT SELECT ("event_id") ON "scan_event", "scanner_change" TO "ticket_maintenance";
REVOKE ALL ON FUNCTION public.peaket_scan_partition_attach(text, date), public.peaket_scan_partition_events(text), public.peaket_scan_partition_drop(text, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.peaket_scan_partition_attach(text, date), public.peaket_scan_partition_events(text), public.peaket_scan_partition_drop(text, date) TO "ticket_maintenance";
REVOKE ALL ON FUNCTION public.peaket_erasure_record(uuid, jsonb, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.peaket_erasure_record(uuid, jsonb, jsonb) TO "ticket_maintenance";

-- 부푼 인덱스 확인용 pgstattuple은 슈퍼유저만 설치할 수 있고 함수의 실행 권한도 슈퍼유저만 줄 수 있다.
-- 권한이 없으면(42501) 이 둘만 건너뛰고 알림을 남긴다. 다른 오류는 잡지 않는다(docs/devops.md §7.2 '도구 판정과 실행기 계약').
DO $$ BEGIN
  CREATE EXTENSION IF NOT EXISTS pgstattuple;
  GRANT EXECUTE ON FUNCTION pgstattuple(regclass) TO "ticket_maintenance";
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'pgstattuple 설치·실행 권한 주기를 건너뛴다: %', SQLERRM;
END $$;
-- 회차의 행을 지우기 직전에 그 사이 걸린 보전 표시를 다시 본다(ADR-0586). 어느 회차인지만 읽는다
GRANT SELECT ("event_id") ON "entry_record_hold" TO "ticket_maintenance";
-- 스캔 기록의 스태프 계정 ID 비우기(회차 종료 뒤 1년). 비울 회차는 함수가 정하고 정비 역할은 그 칸을 읽지 못한다
REVOKE ALL ON FUNCTION public.peaket_scan_staff_due(), public.peaket_scan_staff_clear(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.peaket_scan_staff_due(), public.peaket_scan_staff_clear(uuid[]) TO "ticket_maintenance";
-- 종이 교환 기록의 스태프 계정 ID 비우기(회차 종료 뒤 1년). 표에 바로 고치는 권한은 주지 않는다: 그 칸 말고는 비울 수 없게 함수로만 한다
REVOKE ALL ON FUNCTION public.peaket_paper_exchange_staff_due(), public.peaket_paper_exchange_staff_clear(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.peaket_paper_exchange_staff_due(), public.peaket_paper_exchange_staff_clear(uuid[]) TO "ticket_maintenance";
-- 끝난 부정 예매 양도 잠금 지우기(공연일 + 30일). 어느 계정인지는 읽지 않는다
GRANT SELECT ("case_id", "event_id", "locked", "expires_at"), DELETE ON "fraud_transfer_lock" TO "ticket_maintenance";
GRANT SELECT ("event_id", "starts_at") ON "event_entry_time", "ticket_event_start" TO "ticket_maintenance";
