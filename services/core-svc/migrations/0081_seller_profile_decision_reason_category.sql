-- F-07-9-partner-result 판매자 정보 변경 요청의 반려 사유 범주(docs/data.md seller_profile_change, docs/features/settlement.md §6·§13 J-T45, ADR-0460).
-- 1) 파트너에게 보이는 사유 범주 칸을 더한다. 승인·검토 중과 옛 반려는 비어 있다. 옛 글에서 범주를 짐작해 채우지 않으므로 행을 고치는 문장이 없다.
-- 2) 범주는 반려한 행에만, 정해 둔 다섯 가운데 하나만 둔다. 표를 잠그고 훑지 않게 NOT VALID로 더한 뒤 같은 파일에서 검증한다(0079와 같은 꼴).
-- 3) 파트너(core_partner)의 표 전체 읽기(0066)를 거두고 보일 칸만 읽게 한다. 운영자가 쓴 글(decision_reason)·결정한 사람(decided_by)·감사 칸(audit_*)은
--    자기 행이어도 42501이다(docs/security/authz-matrix.md §5.3). 요청 넣기(INSERT)와 행 보안 정책은 그대로다.
--    이전 판 코드가 파트너 역할로 읽는 칸(id·promoter_id·changes·status·requested_at)은 모두 남아 배포 중에도 돈다.
-- 4) 관제(core_ops)는 0066에서 표 전체 권한을 받아 새 칸도 읽고 쓴다.
ALTER TABLE "seller_profile_change" ADD COLUMN "decision_reason_category" text;
--> statement-breakpoint
ALTER TABLE "seller_profile_change" ADD CONSTRAINT "seller_profile_change_reason_category_check" CHECK ("seller_profile_change"."decision_reason_category" is null or ("seller_profile_change"."status" = 'REJECTED' and "seller_profile_change"."decision_reason_category" in ('EVIDENCE_MISSING', 'EVIDENCE_MISMATCH', 'REGISTRY_MISMATCH', 'DIFFERENT_BUSINESS', 'OTHER'))) NOT VALID;
--> statement-breakpoint
ALTER TABLE "seller_profile_change" VALIDATE CONSTRAINT "seller_profile_change_reason_category_check";
--> statement-breakpoint
REVOKE SELECT ON "seller_profile_change" FROM core_partner;
--> statement-breakpoint
GRANT SELECT ("id", "promoter_id", "changes", "status", "requested_at", "decided_at", "decision_reason_category") ON "seller_profile_change" TO core_partner;
