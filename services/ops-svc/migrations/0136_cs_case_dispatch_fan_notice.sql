-- 추가 확인 이의의 재검토 결과를 그 사람에게 알리는 호출 FAN_NOTICE(ADR-0681, docs/data.md cs_case_dispatch, docs/features/bot-defense.md §12).
-- 목록을 넓히기만 하므로 옛 줄은 모두 맞는다. NOT VALID라 표를 훑지 않고, 0137이 다른 트랜잭션에서 검증한다(docs/devops.md §7.2).
ALTER TABLE cs_case_dispatch
  DROP CONSTRAINT IF EXISTS cs_case_dispatch_call_check,
  ADD CONSTRAINT cs_case_dispatch_call_check CHECK (call IN ('APPEAL_COPY', 'ACCOUNT_HOLD_OPEN', 'QUEUE_RESOLVE', 'TRUST_LABEL', 'ACCOUNT_HOLD_CLOSE', 'FAN_NOTICE')) NOT VALID;
