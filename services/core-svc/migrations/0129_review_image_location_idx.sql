-- peaket:no-transaction
-- 자리를 옮길 사진 찾기(ADR-0582): 가린 후기는 적고, 비공개 자리의 사진도 적다. 두 조각만 담는다.
-- 트랜잭션 밖에서 만든다(docs/devops.md §7.2). 도중에 실패해 INVALID 인덱스가 남으면 DROP INDEX CONCURRENTLY로 지운 뒤 다시 돌린다.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "review_hidden_idx" ON "review" USING btree ("id") WHERE "review"."status" = 'HIDDEN';
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS "review_image_private_idx" ON "review_image" USING btree ("review_id") WHERE "review_image"."location" = 'PRIVATE';
--> statement-breakpoint
ALTER TABLE "review_image" VALIDATE CONSTRAINT "review_image_location_check";
