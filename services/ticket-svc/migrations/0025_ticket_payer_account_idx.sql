-- peaket:no-transaction
-- F-05-11-merge 계정 병합 확인의 결제자 찾기 인덱스(감독 결정 D-1 (가), I-T31). 질의와 계획은 docs/data.md §5.1 '계정 병합 확인의 흡수 계정 티켓 찾기'.
-- 꼴은 §5.1 '후기 자격(ticket)' 줄이 정한 (payer_account_id, event_id) 하나다(구현 리뷰 IR-02). 첫 칸만 쓰는 '결제자 = 흡수 계정'도,
-- (결제자, 회차)로 거르는 후기 자격도 같은 인덱스가 맡아 쓰기 많은 ticket 표의 인덱스가 둘로 늘지 않는다.
-- 보유자 쪽은 0000 ticket_wallet_idx가 맡고, 0022 ticket_fraud_lock_idx는 잠금 사건 표만 담는 부분 인덱스라 쓸 수 없다.
-- ticket은 쓰기가 많은 큰 표라 쓰기를 막지 않는 동시 생성(CONCURRENTLY)으로 만들고, 그래서 이 파일은 트랜잭션 밖에서 문장마다 돈다(docs/devops.md §7.2).
-- 동시 생성이 끊기면 같은 이름의 INVALID 인덱스가 남고 IF NOT EXISTS가 다시 돌 때 그것을 건너뛴다(구현 리뷰 IR-01). 실행기는 성공한 파일만 적용 기록에
-- 남기므로, 먼저 지우는 아래 문장은 끊긴 뒤 다시 돌 때만 무언가를 지운다(처음에는 인덱스가 없다).
-- payer_account_id·event_id는 발권 뒤 바뀌지 않아(양도는 account_id만 바꾼다) HOT 갱신을 막지 않고, 표를 넣을 때 항목이 하나 는다.
DROP INDEX CONCURRENTLY IF EXISTS ticket_payer_account_idx;
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS ticket_payer_account_idx ON ticket (payer_account_id, event_id);
