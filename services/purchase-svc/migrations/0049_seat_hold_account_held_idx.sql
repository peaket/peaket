-- 계정 병합 확인이 계정으로 홀드 원장을 찾는 인덱스(F-05-11-merge-purchase, docs/features/identity.md §2.1 '계정 병합의 첫 구현', docs/data.md §5.1 '계정 병합 확인').
-- 표 정의는 src/modules/inventory/adapters/db/schema.ts다. 앞 스냅샷을 drizzle-kit이 읽지 못해(0047·0048과 같다) SQL과 스냅샷 meta/0049_snapshot.json을 손으로 맞췄다.
-- 인덱스를 아끼는 원장 표(data.md §5.1)의 예외다: 0028 purchase_order_account_idx와 같이 계정으로 원장을 찾을 길이 달리 없다.
-- 쓰는 쪽은 홀드 Lua가 아니라 비동기 원장 적재 소비자이고, 홀드 하나에 인덱스 항목이 둘(넣기, 끝 사건의 상태 갱신) 는다.
-- 파티션 표 부모에 걸면 있는 파티션마다 같은 인덱스가 만들어지고, 새 파티션은 붙일 때 만들어진다(docs/devops.md §7.2).
-- 운영에 나가기 전이라 트랜잭션 안에서 만든다. 운영 뒤에는 파티션마다 CONCURRENTLY + 부모 ON ONLY + ATTACH PARTITION 꼴로 따로 만든다(docs/devops.md §7.2).
CREATE INDEX IF NOT EXISTS "seat_hold_account_held_idx" ON "seat_hold" USING btree ("account_id","held_at");
