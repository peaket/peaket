-- LCH-090 잔여(ADR-0401): 판매 재개 때 다시 열지 않은 회차의 남은 목록과 수요 예측 구독 수 읽기 권한.
-- 1) production.suspension_leftover_event_ids: 재개 때 중지 동안 오픈 시각이 지나 다시 열지 않은 회차 ID 배열(비면 null).
--    재승인·정비가 이 가운데 오픈 시각이 미래로 바뀐 회차만 purchase·queue 판매 중지 표시를 풀고 뺀다(ADR-0123 결정 5).
--    nullable 칸 더하기라 이전 판 코드가 배포 창에 그대로 돈다(N-1 호환). 옛 행은 null(남은 회차 없음)이다.
-- 2) 판매 재개(core_ops)·재승인(core_ops)·승인 직후 사본 쓰기(core_partner 연결)가 그 칸만 고친다.
-- 3) 수요 예측 구독 수(ADR-0078 결정 1 '구독 수는 core-svc가 회차별 수만 넘긴다'): core_ops에 notification_subscription의
--    event_id·kind·status 칸 SELECT만 준다. 계정 칸(account_id)은 읽지 못한다.
-- 승인 본문의 운영자 휠체어석 확인은 0051의 jsonb 칸에 opsChecked로 합치므로 스키마를 바꾸지 않는다(ADR-0401 결정 1).
ALTER TABLE "production" ADD COLUMN IF NOT EXISTS "suspension_leftover_event_ids" jsonb;
--> statement-breakpoint
ALTER TABLE "production" ADD CONSTRAINT "production_suspension_leftover_ids_check" CHECK (
  "suspension_leftover_event_ids" IS NULL OR jsonb_typeof("suspension_leftover_event_ids") = 'array') NOT VALID;
--> statement-breakpoint
ALTER TABLE "production" VALIDATE CONSTRAINT "production_suspension_leftover_ids_check";
--> statement-breakpoint
GRANT UPDATE ("suspension_leftover_event_ids") ON "production" TO core_ops, core_partner;
--> statement-breakpoint
GRANT SELECT ("event_id", "kind", "status") ON "notification_subscription" TO core_ops;
