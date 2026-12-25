-- 기관이 보낸 요청서·허가서 원본과 요청 행의 대상자 값을 제공 대장과 같은 기한에 지운다(ADR-0579, FR-034, 소유자 결정 D25-14).
-- 보류 표시는 요청에도 건다: 제공하지 않고 거부한 요청에는 대장이 없다. 이 표시는 그 요청의 파일과 대상자 값을 모두 남긴다.
ALTER TABLE "data_request" ADD COLUMN IF NOT EXISTS "delete_hold_ref" uuid;
--> statement-breakpoint
ALTER TABLE "data_request" ADD COLUMN IF NOT EXISTS "subjects_erased_at" timestamp with time zone;
--> statement-breakpoint
-- 대상자는 1명 이상이어야 하지만 지운 요청은 빈 목록이다. 지운 때가 없는 빈 목록은 여전히 받지 않는다. 0118이 검증한다
ALTER TABLE "data_request" DROP CONSTRAINT "data_request_subjects_check";
--> statement-breakpoint
ALTER TABLE "data_request" ADD CONSTRAINT "data_request_subjects_check" CHECK (
  jsonb_typeof("subjects") = 'array' and case when "subjects_erased_at" is null then jsonb_array_length("subjects") between 1 and 100 else jsonb_array_length("subjects") = 0 end
) NOT VALID;
--> statement-breakpoint
-- 파기 역할은 대상자 값을 읽지 못한 채 비우기만 한다. 보류 표시는 읽기만 한다
GRANT SELECT ("status", "delete_hold_ref", "subjects_erased_at"), UPDATE ("subjects", "subjects_erased_at") ON "data_request" TO ops_audit_purge;
