-- F-06-4 GAT-310 잔여(ADR-0415): 소명 ID → 소명한 계정 링크(appeal_account).
-- 정본은 docs/data.md appeal_account·cs_case_dispatch, 동작은 docs/features/transfer-refund.md §7.1 '소명이 들어오는 길'
-- (소명이 열리고 닫힐 때 ops-svc가 identity-svc SetAccountHold, kind APPEAL을 보낸다)이다.
-- 소명 CS 건(APPEAL)의 건 요청에는 계정이 없다(본문 없음). ops-svc가 소명을 원본(사건·예매 제한)과 대조해 받을 때
-- 그 계정을 먼저 이 표에 적고, 건을 열고 닫는 트랜잭션이 넣은 병합 막기 호출(cs_case_dispatch ACCOUNT_HOLD_OPEN·CLOSE)이 이 계정을 싣는다.
-- appeal_id는 core 논리 DB appeal.id(= 소명 건의 target_ref)라 외래키가 없다. 계정 원문 외의 소명 내용은 두지 않는다.
CREATE TABLE IF NOT EXISTS appeal_account (
  appeal_id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  created_at timestamptz NOT NULL
);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON appeal_account TO ops_app;
