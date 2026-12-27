-- 0126이 NOT VALID로 더한 검사를 옛 줄까지 검증한다(ADR-0623). 다른 트랜잭션이라 훑는 동안 승인 업무 쓰기를 막지 않는다(SHARE UPDATE EXCLUSIVE).
ALTER TABLE approval_request VALIDATE CONSTRAINT approval_request_reclaim_notice_state_check;
ALTER TABLE approval_request VALIDATE CONSTRAINT approval_request_reclaim_appeal_check;
