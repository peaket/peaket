-- peaket:no-transaction
-- 관제 팬 조회에서 저장된 예매자 이름 전체로 찾는 색인(SCR-066, ADR-0657). 계정 표가 커 쓰기를 막지 않게 트랜잭션 밖에서 만든다.
-- 찾기 SQL(src/modules/fan-read/adapters/db/drizzle-fan-accounts.ts)의 식·조건과 글자까지 같아야 색인을 쓴다. id를 함께 담아 흔한 이름도 차례대로 앞의 몇 줄만 읽는다.
-- 끊겨 INVALID 인덱스가 남은 채 다시 돌면 IF NOT EXISTS가 그것을 건너뛰므로 먼저 지운다(docs/devops.md §7.2).
DROP INDEX CONCURRENTLY IF EXISTS "account_saved_booker_name_idx";
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "account_saved_booker_name_idx"
  ON "account" (normalize(btrim("saved_booker_name"), NFC), "id")
  WHERE "saved_booker_name" IS NOT NULL;
