-- 매표소에서 남은 좌석을 파는 역할 box_office(매표 담당)를 배정과 스캐너 세션에 더한다(ADR-0648 결정 8). 옛 행은 모두 새 검사도 만족한다.
-- 대리 승인 세션은 gate_staff만이라는 scanner_session_proxy_role_check는 바꾸지 않는다. 매표 담당 세션은 대리로 만들지 못한다.
-- NOT VALID로 바꿔 표를 훑는 동안 쓰기를 막지 않는다. 훑기는 0065가 한다.
ALTER TABLE "staff_assignment" DROP CONSTRAINT "staff_assignment_role_check", ADD CONSTRAINT "staff_assignment_role_check" CHECK ("staff_assignment"."role" in ('gate_staff', 'gate_lead', 'box_office')) NOT VALID;--> statement-breakpoint
ALTER TABLE "scanner_session" DROP CONSTRAINT "scanner_session_role_check", ADD CONSTRAINT "scanner_session_role_check" CHECK ("scanner_session"."role" in ('gate_staff', 'gate_lead', 'box_office')) NOT VALID;
