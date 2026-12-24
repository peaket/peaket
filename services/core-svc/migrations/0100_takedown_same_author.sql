-- 법률 결정 1(ADR-0548): 통보받은 글쓴이의 다른 후기를 가린 까닭 SAME_AUTHOR를 받는다. 옛 행은 모두 새 검사도 만족한다.
-- 검사 제약을 NOT VALID로 바꿔 표를 훑는 동안 쓰기를 막지 않는다. 훑기는 0101이 한다.
ALTER TABLE "takedown_action" DROP CONSTRAINT "takedown_action_reason_check", ADD CONSTRAINT "takedown_action_reason_check" CHECK ("takedown_action"."reason" in ('NOTICE', 'SAME_CONTENT', 'SAME_AUTHOR', 'RIGHTS_TEMP', 'POLICY', 'FILMING_HOLD')) NOT VALID;
