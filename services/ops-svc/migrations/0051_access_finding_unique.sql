-- F-06-5 OPS-275: 한 점검(review) 안에서 같은 규칙·대상 이상 건은 한 번만 만든다.
-- 매일 탐지 작업이 여러 파드에서 동시에 돌아도 같은 finding이 두 번 들어가지 않게 한다.
CREATE UNIQUE INDEX IF NOT EXISTS "access_finding_review_rule_subject_uq"
  ON "access_finding" USING btree ("review_id", "rule", "subject_account_id");
