-- 파트너가 회차 입장 정책(재입장 허용 여부)을 바꾸는 경로(PUT /v1/partner/events/{eventId}/entry-policy, FR-022, POL-018, ADR-0536)의 칸 권한.
-- 0008이 core_partner에 준 회차 고치기 칸에 재입장 칸 하나를 더한다. 행 보안(자기 테넌트의 행만)은 0004 그대로다.
GRANT UPDATE ("reentry_allowed") ON "event" TO core_partner;
