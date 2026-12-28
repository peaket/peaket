-- 0045가 NOT VALID로 더한 두 검사를 옛 행까지 확인한다(ADR-0648). 다른 트랜잭션이라 훑는 동안 발권과 스캔 저장을 막지 않는다(SHARE UPDATE EXCLUSIVE).
ALTER TABLE ticket VALIDATE CONSTRAINT ticket_paper_account_check;
--> statement-breakpoint
ALTER TABLE scanner_change VALIDATE CONSTRAINT scanner_change_kind_check;
