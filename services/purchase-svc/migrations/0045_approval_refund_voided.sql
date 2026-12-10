-- F-06-3 T1 승인된 예외 환불 기록(approval_refund)의 상태에 VOIDED를 더한다.
-- 정본 docs/data.md approval_refund.status는 REQUESTED|REFUND_PENDING|REFUNDED|VOIDED이고, CS가 취소를 무효로 끝내면
-- 환불 기록도 그 사실을 따라간다(0041의 CHECK는 셋만 허용했다).
ALTER TABLE "approval_refund" DROP CONSTRAINT IF EXISTS "approval_refund_status_check";
--> statement-breakpoint
ALTER TABLE "approval_refund" ADD CONSTRAINT "approval_refund_status_check"
  CHECK ("status" in ('REQUESTED', 'REFUND_PENDING', 'REFUNDED', 'VOIDED')) NOT VALID;
