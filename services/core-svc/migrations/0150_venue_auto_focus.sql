-- 자동 배정이 먼저 주는 자리의 기준점(ADR-0608 결정 4, POL-035). 빈 칸 둘을 더하기만 하므로 앞 판의 코드와 함께 돌아도 된다.
-- 이 칸이 생기기 전에 저장한 배치는 비어 있고, 자동 배정은 지금처럼 구역 차례대로 준다.
ALTER TABLE "venue" ADD COLUMN "auto_focus_x" integer;
--> statement-breakpoint
ALTER TABLE "venue" ADD COLUMN "auto_focus_y" integer;
--> statement-breakpoint
GRANT UPDATE ("auto_focus_x", "auto_focus_y") ON "venue" TO core_partner;
