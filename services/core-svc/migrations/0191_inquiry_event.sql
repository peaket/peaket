-- 같은 회차의 답 없는 문의를 묶어 찾는다(FR-057, ADR-0709). 관련 주문이 있는 새 문의에만 회차가 남는다.
-- 앞서 접수한 문의는 비어 있다. 회차로 거르면 나오지 않고 유형으로 거르면 나온다.
ALTER TABLE "inquiry" ADD COLUMN IF NOT EXISTS "event_id" uuid;
