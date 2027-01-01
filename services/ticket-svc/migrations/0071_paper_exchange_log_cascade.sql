-- 표의 기록을 지우면 그 표의 종이 교환 기록도 함께 지운다(ADR-0719 결정 10, docs/data.md §6).
-- 앱 역할에는 표와 기록을 지울 권한이 없고, 정비 역할이 표를 지울 때만 데이터베이스가 기록을 따라 지운다.
-- 행을 훑지 않게 NOT VALID로 더하고 옛 행은 0072가 확인한다(docs/devops.md §7.2).
ALTER TABLE paper_exchange_log
  DROP CONSTRAINT paper_exchange_log_ticket_id_fkey,
  ADD CONSTRAINT paper_exchange_log_ticket_id_fkey FOREIGN KEY (ticket_id) REFERENCES ticket (id) ON DELETE CASCADE NOT VALID;
