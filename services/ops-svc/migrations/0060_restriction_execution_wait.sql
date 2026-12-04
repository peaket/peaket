-- F-06-4 GAT-310 남은 몫(ADR-0422 결정 6): 예매 제한 승인의 두 곳 반영 기다림·반영 실패 경보·남용 사유·소명 계정 링크 파기.
-- 정본은 docs/data.md approval_request·booking_restriction·booking_restriction_dispatch·appeal_account, 동작은 docs/features/transfer-refund.md §7.2 T14~T16·§13,
-- docs/features/queue-admission.md §6 '예매 제한 확인'이다.
-- ① approval_request.execution_due_at: 예매 제한 승인(FRAUD_ACTION RESTRICT·LIFT_RESTRICTION, BOOKING_RESTRICTION)의 처리 기한(실행 시작 + 1영업일, 앱 시계로 넣는다).
--    작업 워커가 EXECUTING인 승인을 처리 기한 차례로 읽으므로 부분 인덱스를 둔다(WHERE status = 'EXECUTING').
-- ② booking_restriction.approval_id: 그 행을 마지막으로 쓴 승인(걸기·풀기). 마무리가 그 승인의 행을 찾고 다시 실행이 같은 제한 ID·판을 쓴다.
--    approval_request를 가리키지만 같은 사건의 새 제한은 행 ID를 바꿔 쓰고(0057과 같은 까닭) 옛 행도 남으므로 외래키는 걸지 않는다.
-- ③ booking_restriction.reason_code: 사람 확인 남용 제한(ABUSE, ADR-0422 결정 4)을 더한다. 옛 행은 FRAUD뿐이라 NOT VALID로 걸어 새 행부터 검사한다(0053과 같은 꼴).
-- ④ booking_restriction_dispatch.failed_alert_key: 열어 둔 반영 실패 경보(BOOKING_RESTRICTION_DISPATCH_FAILED)의 열쇠. 반영되면 비운다(ADR-0422 결정 2).
-- ⑤ 소명 계정 링크 파기(appeal-account-purge, ADR-0422 결정 5)는 릴레이 정비 리더(ops_maintenance)가 돈다: appeal_account 읽기·지우기와
--    cs_case의 소명 건 칸(종류·대상·상태·해결 시각) 읽기만 준다.
-- close_reason(EXECUTION_DEADLINE)과 경보 종류는 열거 검사가 없는 text라 더할 것이 없다. 운영에 나가기 전이라 인덱스는 트랜잭션 안에서 만든다(docs/devops.md §7.2).
ALTER TABLE "approval_request" ADD COLUMN IF NOT EXISTS "execution_due_at" timestamp with time zone;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "approval_request_execution_due_idx" ON "approval_request" ("execution_due_at", "id") WHERE "status" = 'EXECUTING';
--> statement-breakpoint
ALTER TABLE "booking_restriction" ADD COLUMN IF NOT EXISTS "approval_id" uuid;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "booking_restriction_approval_idx" ON "booking_restriction" ("approval_id");
--> statement-breakpoint
ALTER TABLE "booking_restriction" DROP CONSTRAINT IF EXISTS "booking_restriction_reason_code_check";
--> statement-breakpoint
ALTER TABLE "booking_restriction" ADD CONSTRAINT "booking_restriction_reason_code_check"
  CHECK ("reason_code" IN ('FRAUD', 'ABUSE')) NOT VALID;
--> statement-breakpoint
ALTER TABLE "booking_restriction_dispatch" ADD COLUMN IF NOT EXISTS "failed_alert_key" text;
--> statement-breakpoint
ALTER TABLE "booking_restriction_dispatch" ADD CONSTRAINT "booking_restriction_dispatch_failed_alert_key_check"
  CHECK ("failed_alert_key" IS NULL OR char_length("failed_alert_key") <= 200) NOT VALID;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ops_maintenance') THEN
    CREATE ROLE ops_maintenance NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ops_maintenance' AND (rolsuper OR rolbypassrls)) THEN
    RAISE EXCEPTION 'ops_maintenance 역할은 SUPERUSER·BYPASSRLS가 없어야 한다';
  END IF;
END
$$;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO ops_maintenance;
--> statement-breakpoint
GRANT SELECT ("appeal_id", "created_at"), DELETE ON "appeal_account" TO ops_maintenance;
--> statement-breakpoint
GRANT SELECT ("kind", "target_ref", "status", "resolved_at") ON "cs_case" TO ops_maintenance;
