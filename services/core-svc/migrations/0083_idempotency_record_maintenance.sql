-- FIX-maintenance-tasks-2026-12-14 AZ-T17 ⑧: 정비 역할이 보관 기간(24시간)이 지난 멱등 기록만 보고 지우게 한다(ADR-0337 결정 3 보충, docs/security/authz-matrix.md §5.3).
-- 까닭: 0041은 정비 연결이 표 소유자로 돈다고 보고 정책을 두지 않았다. 정비가 따로 나눈 역할 core_maintenance로 돌게 된 뒤로는(F-09-2) 정책이 없으면 한 행도 지우지 못한다.
-- 칸 읽기와 지우기 권한은 db/roles.sql이 준다. 넣기·고치기는 권한도 정책도 없다.
-- 다시 돌려도 같은 결과가 나오게 정책은 지우고 만든다(0041과 같은 꼴).
DROP POLICY IF EXISTS "idempotency_record_maintenance_read" ON "idempotency_record";
--> statement-breakpoint
CREATE POLICY "idempotency_record_maintenance_read" ON "idempotency_record" FOR SELECT TO core_maintenance
  USING ("created_at" < now() - interval '24 hours');
--> statement-breakpoint
DROP POLICY IF EXISTS "idempotency_record_maintenance_delete" ON "idempotency_record";
--> statement-breakpoint
CREATE POLICY "idempotency_record_maintenance_delete" ON "idempotency_record" FOR DELETE TO core_maintenance
  USING ("created_at" < now() - interval '24 hours');
