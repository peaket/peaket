-- 굿즈 주문번호 정본 칸·유일 색인·일별 일련번호(ADR-0396, F-06-5).
-- 1) order_number는 nullable로 더한다(N-1 호환). 새 코드는 항상 채우고, 옛 코드가 넣는 행은 읽을 때 옛 파생값으로 물러난다.
-- 2) 기존 행은 옛 표시값(M + UUID 앞 12자리 16진)을 보존한다. 같은 밀리초 주문은 앞 12자리가 같으므로
--    두 번째부터 M + md5(id) 앞 12자리 16진으로 결정적으로 바꾼다.
--    옛 값이 우연히 모두 숫자(M + 12자리)면 새 꼴(M + 날짜 6자리 + 일련번호 6자리)과 겹칠 수 있어 md5 꼴로 바꾼다.
-- 3) 일별 일련번호 표는 주문 만들기 앞의 INSERT ... ON CONFLICT (day) DO UPDATE가 쓴다.
CREATE TABLE "merch_order_number_sequence" (
  "day" date PRIMARY KEY NOT NULL,
  "next" integer NOT NULL,
  CONSTRAINT "merch_order_number_sequence_next_check" CHECK ("next" >= 1)
);
--> statement-breakpoint
ALTER TABLE "merch_order" ADD COLUMN IF NOT EXISTS "order_number" text;
--> statement-breakpoint
UPDATE "merch_order"
SET "order_number" = 'M' || upper(substr(replace("id"::text, '-', ''), 1, 12))
WHERE "order_number" IS NULL;
--> statement-breakpoint
WITH ranked AS (
  SELECT "id", row_number() OVER (PARTITION BY "order_number" ORDER BY "ordered_at", "id") AS rn
  FROM "merch_order"
  WHERE "order_number" IS NOT NULL
)
UPDATE "merch_order" AS o
SET "order_number" = 'M' || upper(substr(md5(o."id"::text), 1, 12))
FROM ranked AS r
WHERE r."id" = o."id" AND r.rn > 1;
--> statement-breakpoint
UPDATE "merch_order"
SET "order_number" = 'M' || upper(substr(md5("id"::text), 1, 12))
WHERE "order_number" ~ '^M[0-9]{12}$';
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "merch_order_order_number_uq" ON "merch_order" USING btree ("order_number");
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "merch_order_number_sequence" TO core_app;
