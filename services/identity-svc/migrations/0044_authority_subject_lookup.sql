-- F-03-8 수사기관 자료 원천의 대상자 찾기(docs/features/control-tower.md §9 '자료 추출·제출 승인' 대상자 잇기, ADR-0430, 감독 결정 S-3 (가)).
-- 자료 요청은 탈퇴 대기·병합된 계정도 찾아야 해 ACTIVE만 담는 0040 색인을 쓰지 못한다. 상태 조건 없이 전화 숫자·소문자 이메일 식 색인을 둔다.
-- 찾기 SQL(src/modules/authority-data/adapters/db/drizzle-authority-accounts.ts)의 식·조건과 글자까지 같아야 색인을 쓴다.
-- 운영 전이라 0040처럼 트랜잭션 안에서 만든다(쓰기 잠금이 색인 만드는 동안 걸린다). 운영 뒤에 이 꼴을 다시 쓰면 CONCURRENTLY 파일(no-transaction 표시)로 나눈다(docs/devops.md §7.2).
CREATE INDEX IF NOT EXISTS "account_phone_digits_idx"
  ON "account" (regexp_replace("phone", '[^0-9]', '', 'g'))
  WHERE "phone" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "account_email_lower_idx"
  ON "account" (lower("email"))
  WHERE "email" IS NOT NULL;
