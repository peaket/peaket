-- 0115가 NOT VALID로 더한 두 사람 검사를 옛 줄까지 검증한다(SHARE UPDATE EXCLUSIVE라 쓰기를 막지 않는다).
-- 어긋난 줄이 있으면 여기서 멈춘다. 그 줄은 판정한 사람이 스스로 확정한 것이므로 감사 기록과 대조하고 고친 뒤 다시 돌린다.
ALTER TABLE event_cancellation_request VALIDATE CONSTRAINT event_cancellation_two_people_check;
