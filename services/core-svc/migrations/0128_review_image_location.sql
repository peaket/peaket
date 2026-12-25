-- 가린 후기의 사진을 비공개 자리로 옮긴다(ADR-0582, POL-044). 파일이 지금 어느 자리에 있는지 행에 적는다.
ALTER TABLE "review_image" ADD COLUMN IF NOT EXISTS "location" text DEFAULT 'PUBLIC' NOT NULL;
--> statement-breakpoint
ALTER TABLE "review_image" ADD CONSTRAINT "review_image_location_check" CHECK ("location" in ('PUBLIC', 'PRIVATE')) NOT VALID;
--> statement-breakpoint
GRANT UPDATE ("location") ON "review_image" TO core_app, core_maintenance;
