-- 운영 결제 도구가 매표소 판매의 환불도 다룬다(ADR-0690, docs/data.md payment_ops_action). 받는 값을 넓히기만 하므로 옛 줄은 모두 맞는다.
-- NOT VALID라 표를 훑지 않고, 0139가 다른 트랜잭션에서 검증한다(docs/devops.md §7.2).
ALTER TABLE payment_ops_action
  DROP CONSTRAINT IF EXISTS payment_ops_action_domain_check,
  ADD CONSTRAINT payment_ops_action_domain_check CHECK (domain IN ('TICKET', 'GOODS', 'WALKUP')) NOT VALID;
