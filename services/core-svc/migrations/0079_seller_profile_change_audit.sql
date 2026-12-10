-- F-07-9-audit 판매자 정보 변경 결정의 ops 감사 보내기 칸(docs/data.md seller_profile_change, docs/features/settlement.md §8 '판매자 정보 변경 결정' 행·§12, J-T43 ⑦).
-- 1) 결정된 행마다 ops-svc 감사 받기(SELLER_PROFILE_CHANGE_DECIDED)가 받은 시각, 거절 수, 거절 3번 [가정]으로 더 보내지 않기로 한 시각을 둔다.
--    새 칸은 기본값(시각 둘은 NULL, 거절 0)이라 결정 트랜잭션이 쓸 것이 늘지 않는다. 미전송 = 결정 시각이 있고 보낸 시각·영구 실패 시각이 빈 행.
--    이미 결정된 옛 행도 미전송으로 읽혀 core relay 재전송 고리가 한 번 보낸다(감사 체인에 빠진 결정이 남지 않게, 계획 §3).
-- 2) 권한은 더하지 않는다: core_ops는 0066에서 표 전체 SELECT·INSERT·UPDATE와 행 보안 정책(FOR ALL)을 받았고, core_app은 0066에서 회수됐다.
--    파트너 응답은 칸을 골라 읽으므로 새 칸이 나가지 않는다.
-- 3) 거절 수 CHECK는 표를 잠그고 훑지 않게 NOT VALID로 더한 뒤 같은 파일에서 검증한다(새 칸은 모두 기본값 0이라 바로 끝난다, 0071과 같은 꼴).
-- 4) 재전송 고리가 읽는 미전송 부분 인덱스는 트랜잭션 밖 파일 0080에서 CONCURRENTLY로 만든다(docs/devops.md §7.2·§7.3 Squawk require-concurrent-index-creation).
ALTER TABLE "seller_profile_change" ADD COLUMN "audit_sent_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "seller_profile_change" ADD COLUMN "audit_refused_count" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "seller_profile_change" ADD COLUMN "audit_failed_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "seller_profile_change" ADD CONSTRAINT "seller_profile_change_audit_refused_count_check" CHECK ("seller_profile_change"."audit_refused_count" >= 0) NOT VALID;
--> statement-breakpoint
ALTER TABLE "seller_profile_change" VALIDATE CONSTRAINT "seller_profile_change_audit_refused_count_check";
