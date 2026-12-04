-- peaket:no-transaction
-- F-05-11-merge 계정 병합 확인의 결제자 찾기 인덱스(감독 결정 D-1 (가), I-T31). 정본 자리: docs/data.md §5.1 '계정 병합 확인의 흡수 계정 티켓 찾기'.
-- 흡수 계정이 결제자인 표를 1초 기한 안에서 표 전체를 훑지 않고 찾는다(보유자 쪽은 0000 ticket_wallet_idx가 맡는다).
-- 있던 결제자 인덱스는 잠금 사건이 있는 표만 담는 0022 ticket_fraud_lock_idx(부분 인덱스)뿐이라 쓸 수 없다.
-- ticket은 쓰기가 많은 큰 표라 쓰기를 막지 않는 동시 생성(CONCURRENTLY)으로 만들고, 그래서 이 파일은 트랜잭션 밖에서 돈다(docs/devops.md §7.2).
-- payer_account_id는 발권 뒤 바뀌지 않아(양도는 account_id만 바꾼다) HOT 갱신을 막지 않고, 표를 넣을 때 항목이 하나 는다.
CREATE INDEX CONCURRENTLY IF NOT EXISTS ticket_payer_account_idx ON ticket (payer_account_id);
