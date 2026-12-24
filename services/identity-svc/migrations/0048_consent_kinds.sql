-- 법률 결정 6(ADR-0550): 개인정보의 홍보 이용 동의(MARKETING_USE)와 연계정보 별도 동의(CI_LINKAGE)를 받는다. 옛 행은 모두 새 검사도 만족한다.
-- NOT VALID로 바꿔 표를 훑는 동안 쓰기를 막지 않는다. 훑기는 0049가 한다.
ALTER TABLE "consent" DROP CONSTRAINT "consent_kind_check", ADD CONSTRAINT "consent_kind_check" CHECK ("consent"."kind" in ('TERMS', 'PRIVACY_REQUIRED', 'PRIVACY_PHONE', 'MARKETING', 'MARKETING_USE', 'CI_LINKAGE')) NOT VALID;
