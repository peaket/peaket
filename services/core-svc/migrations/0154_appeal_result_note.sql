-- 소명 결과와 함께 팬에게 보이는 담당자의 검토 사유(ADR-0625, docs/data.md appeal). 소명 글을 지울 때 함께 지운다.
ALTER TABLE "appeal" ADD COLUMN "result_note" text;
--> statement-breakpoint
ALTER TABLE "appeal" ADD CONSTRAINT "appeal_result_note_check" CHECK ("appeal"."result_note" is null or char_length("appeal"."result_note") <= 1000) NOT VALID;
