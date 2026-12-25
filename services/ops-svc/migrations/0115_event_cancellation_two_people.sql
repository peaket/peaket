-- 회차 취소를 판정한 사람이 스스로 확정하지 못하게 DB도 막는다(unbuilt U-03, ADR-0597 결정 3, docs/features/transfer-refund.md §5 '확정').
-- 앱의 검사(approver-ineligible)와 같은 뜻이다: 둘이 모두 적혔을 때 같은 계정이면 거절한다.
-- NOT VALID로 더해 긴 잠금 없이 새로 쓰는 줄부터 막는다. 옛 줄의 검증은 0116이 한다.
ALTER TABLE event_cancellation_request DROP CONSTRAINT IF EXISTS event_cancellation_two_people_check;
ALTER TABLE event_cancellation_request ADD CONSTRAINT event_cancellation_two_people_check
  CHECK (approved_by IS NULL OR judged_by IS NULL OR approved_by <> judged_by) NOT VALID;
