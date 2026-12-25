-- payment-svc DB 역할(BAS-060, F-09-2). 공용 실행기가 드라이런이 아니면 매 실행 끝에 DDL 역할 연결로 다시 적용한다(scripts/migrate.mjs의 rolesFile).
-- 여러 번 적용해도 결과가 같아야 한다(역할은 없을 때만 만들고, 권한 주기·거두기는 되풀이해도 같다).
-- 앱 DML 역할 payment_app, Outbox 릴레이 payment_outbox_relay, 정비 payment_maintenance.
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'payment_app') THEN CREATE ROLE "payment_app" NOLOGIN; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'payment_outbox_relay') THEN CREATE ROLE "payment_outbox_relay" NOLOGIN; END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'payment_maintenance') THEN CREATE ROLE "payment_maintenance" NOLOGIN; END IF; END $$;

-- 앱 역할의 표 권한(docs/data.md §2 '앱 역할의 표 권한'). 새 표는 여기나 '앱이 쓰지 않는 표'에 적는다(tools/ci/app-role-grants.mjs가 본다).
DO $$ BEGIN  -- 손으로 넓힌 권한과 이제 쓰지 않는 권한을 거둔다. 앱 역할이 표 주인인 데모에서는 거두지 않는다
  IF NOT pg_has_role('payment_app', (SELECT relowner FROM pg_class WHERE oid = 'public.outbox'::regclass), 'USAGE') THEN
    REVOKE ALL ON ALL TABLES IN SCHEMA public FROM "payment_app";
  END IF;
END $$;
GRANT SELECT, INSERT, UPDATE ON "compensation_transfer" TO "payment_app";
GRANT SELECT, INSERT, UPDATE ON "event_pg_config" TO "payment_app";
GRANT SELECT, INSERT ON "guarantee_collection" TO "payment_app";
GRANT INSERT ON "outbox" TO "payment_app";
GRANT SELECT, INSERT, UPDATE ON "partner_receivable" TO "payment_app";
GRANT SELECT, INSERT, UPDATE ON "payment" TO "payment_app";
GRANT SELECT, INSERT, UPDATE ON "payment_cancel" TO "payment_app";
GRANT SELECT, UPDATE ON "payment_auto_cancel_control" TO "payment_app";
GRANT SELECT, INSERT, UPDATE ON "payment_channel_limit" TO "payment_app";
GRANT SELECT, INSERT, UPDATE, DELETE ON "payment_confirm_job" TO "payment_app";
GRANT SELECT, INSERT, UPDATE ON "payment_entry_pause" TO "payment_app";
GRANT SELECT, INSERT, UPDATE, DELETE ON "payment_entry_trial" TO "payment_app";
GRANT SELECT, INSERT, UPDATE, DELETE ON "payment_event" TO "payment_app";
GRANT SELECT, INSERT ON "payment_ops_correction" TO "payment_app";
GRANT SELECT, INSERT, UPDATE ON "payment_pg_channel_observed" TO "payment_app";
GRANT SELECT, INSERT, UPDATE, DELETE ON "payout" TO "payment_app";
GRANT SELECT, INSERT, UPDATE ON "payout_account" TO "payment_app";
GRANT SELECT, INSERT, UPDATE ON "payout_account_change" TO "payment_app";
GRANT SELECT, INSERT, UPDATE, DELETE ON "payout_batch" TO "payment_app";
GRANT INSERT ON "payout_batch_audit" TO "payment_app";
GRANT INSERT ON "payout_retry_audit" TO "payment_app";
GRANT SELECT, INSERT ON "pg_balance_reconciliation" TO "payment_app";
GRANT SELECT, INSERT, UPDATE ON "pg_switch" TO "payment_app";
GRANT SELECT, INSERT, UPDATE ON "portone_ledger_sync" TO "payment_app";
GRANT SELECT, INSERT, UPDATE ON "portone_partner" TO "payment_app";
GRANT SELECT, INSERT ON "portone_transfer" TO "payment_app";
GRANT SELECT, INSERT ON "receivable_action" TO "payment_app";
GRANT SELECT, INSERT ON "receivable_move" TO "payment_app";
GRANT SELECT, INSERT ON "receivable_movement" TO "payment_app"; -- 까닭: receivable_move 보기(security_invoker)의 바탕 표
GRANT SELECT, INSERT, UPDATE ON "reconciliation_diff" TO "payment_app";
GRANT SELECT, INSERT, UPDATE ON "reconciliation_run" TO "payment_app";
GRANT SELECT, INSERT, UPDATE, DELETE ON "reconciliation_seen" TO "payment_app";
GRANT SELECT, INSERT, UPDATE ON "seller_kyc" TO "payment_app";
GRANT SELECT, INSERT, UPDATE ON "settlement_alert_request" TO "payment_app";
GRANT SELECT, INSERT, UPDATE ON "settlement_case_request" TO "payment_app";
GRANT SELECT, INSERT, UPDATE ON "settlement_recalculation" TO "payment_app";
GRANT SELECT, INSERT, UPDATE ON "settlement_refund_scan" TO "payment_app";
GRANT SELECT, INSERT, UPDATE ON "settlement_statement" TO "payment_app";
GRANT INSERT ON "settlement_statement_audit" TO "payment_app";
GRANT SELECT, INSERT ON "settlement_webhook_receipt" TO "payment_app";
GRANT SELECT, INSERT, UPDATE ON "statement_adjustment" TO "payment_app";
GRANT SELECT, INSERT, UPDATE ON "statement_dispute" TO "payment_app";
GRANT SELECT, INSERT ON "statement_source" TO "payment_app";
GRANT SELECT, INSERT, UPDATE ON "toss_seller" TO "payment_app";
GRANT SELECT, INSERT ON "webhook_receipt" TO "payment_app";
GRANT USAGE ON SEQUENCE "outbox_seq" TO "payment_app";
-- 앱이 쓰지 않는 표: peaket_migration(마이그레이션 실행기)
-- 앱이 하지 않는 일: webhook_receipt DELETE(정비 역할이 오래된 수신 기록을 지운다)

GRANT SELECT ON outbox TO "payment_outbox_relay";
GRANT UPDATE (sent_at) ON outbox TO "payment_outbox_relay";

-- 정비 역할은 파티션 부모 표의 통계를 다시 모은다(ANALYZE, docs/data.md §2 '파티션 표 규칙'). Outbox는 여섯 서비스 모두의 파티션 부모 표다.
GRANT MAINTAIN ON outbox TO "payment_maintenance";
-- 파티션을 붙이고 지우는 일은 표 주인의 함수 둘로만 한다(docs/data.md §2 '정비 역할의 파티션 함수', ADR-0458). 실행 권한은 정비 역할에만 있다.
-- PUBLIC은 마이그레이션이 이미 거뒀지만, 손으로 넓힌 권한을 다음 실행이 되돌리게 여기서도 거둔다.
REVOKE ALL ON FUNCTION public.peaket_partition_attach(text, date), public.peaket_partition_drop(text, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.peaket_partition_attach(text, date), public.peaket_partition_drop(text, date) TO "payment_maintenance";

-- 결제 보존 지우기가 같은 트랜잭션에서 파기 기록 사건(audit.data-erased)을 적는다(ADR-0555).
-- 정비 역할은 Outbox에 직접 넣지 못한다. 다른 사건을 지어내지 못하게 파기 기록만 적는 함수의 실행 권한만 준다.
REVOKE INSERT ON "outbox" FROM "payment_maintenance";
REVOKE USAGE ON SEQUENCE "outbox_seq" FROM "payment_maintenance";
REVOKE ALL ON FUNCTION public.peaket_erasure_record(uuid, jsonb, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.peaket_erasure_record(uuid, jsonb, jsonb) TO "payment_maintenance";

GRANT MAINTAIN ON "payment" TO "payment_maintenance";
GRANT DELETE ON "payment" TO "payment_maintenance";
GRANT MAINTAIN ON "payment_event" TO "payment_maintenance";
GRANT DELETE ON "payment_event" TO "payment_maintenance";
-- F-01-11-s2 OPS-140: 보존 지우기는 `select id ... for update`로 지울 행을 고르므로 id의 SELECT·UPDATE 권한이 필요하다.
-- 자식 표는 `delete ... where payment_id = ...`가 payment_id를 읽으므로 SELECT를 함께 준다.
GRANT SELECT ("id"), UPDATE ("id") ON "payment" TO "payment_maintenance";
GRANT SELECT ("payment_id"), DELETE ON "payment_event" TO "payment_maintenance";
GRANT SELECT ("payment_id"), DELETE ON "payment_confirm_job" TO "payment_maintenance";
GRANT SELECT ("payment_id"), DELETE ON "payment_cancel" TO "payment_maintenance";
GRANT MAINTAIN ON "webhook_receipt" TO "payment_maintenance";
GRANT DELETE ON "webhook_receipt" TO "payment_maintenance";
-- 웹훅 기록 지우기의 조건이 읽는 칸만 연다(본문은 읽지 못한다).
GRANT SELECT ("pg", "dedup_key", "received_at") ON "webhook_receipt" TO "payment_maintenance";
GRANT MAINTAIN ON "reconciliation_diff" TO "payment_maintenance";
GRANT DELETE ON "reconciliation_diff" TO "payment_maintenance";

-- 부푼 인덱스 확인용 pgstattuple은 슈퍼유저만 설치할 수 있고 함수의 실행 권한도 슈퍼유저만 줄 수 있다.
-- 권한이 없으면(42501) 이 둘만 건너뛰고 알림을 남긴다. 다른 오류는 잡지 않는다(docs/devops.md §7.2 '도구 판정과 실행기 계약').
DO $$ BEGIN
  CREATE EXTENSION IF NOT EXISTS pgstattuple;
  GRANT EXECUTE ON FUNCTION pgstattuple(regclass) TO "payment_maintenance";
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'pgstattuple 설치·실행 권한 주기를 건너뛴다: %', SQLERRM;
END $$;
