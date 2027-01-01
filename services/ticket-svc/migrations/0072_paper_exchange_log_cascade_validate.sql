-- 0071이 NOT VALID로 더한 외래키를 옛 행까지 확인한다. 다른 트랜잭션이라 훑는 동안 표를 바꾸고 기록하는 일을 막지 않는다(SHARE UPDATE EXCLUSIVE).
ALTER TABLE paper_exchange_log VALIDATE CONSTRAINT paper_exchange_log_ticket_id_fkey;
