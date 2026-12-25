-- 총괄이 모두 잠겼을 때의 해제 링크(ADR-0571 결정 4)를 admin_account_request에 남기려고 종류 UNLOCK_LINK를 더한다. 옛 행은 모두 새 검사도 만족한다.
-- NOT VALID로 바꿔 표를 훑는 동안 쓰기를 막지 않는다. 훑기는 0056이 한다.
ALTER TABLE "admin_account_request" DROP CONSTRAINT "admin_account_request_kind_check", ADD CONSTRAINT "admin_account_request_kind_check" CHECK ("admin_account_request"."kind" in ('INVITE', 'CHANGE_ROLE', 'REINVITE', 'REMOVE', 'DESIGNATE', 'REVOKE_DESIGNATION', 'TERMINATE_SESSIONS', 'UNLOCK_LINK')) NOT VALID;
