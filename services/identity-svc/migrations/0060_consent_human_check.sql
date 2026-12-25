-- 사람 확인 도구(국외 이전)의 동의(HUMAN_CHECK)를 남긴다(ADR-0590). 옛 행은 모두 새 검사도 만족한다.
-- NOT VALID로 바꿔 표를 훑는 동안 쓰기를 막지 않는다. 훑기는 0061이 한다.
ALTER TABLE "consent" DROP CONSTRAINT "consent_kind_check", ADD CONSTRAINT "consent_kind_check" CHECK ("consent"."kind" in ('TERMS', 'PRIVACY_REQUIRED', 'PRIVACY_PHONE', 'MARKETING', 'MARKETING_USE', 'CI_LINKAGE', 'HUMAN_CHECK')) NOT VALID;
