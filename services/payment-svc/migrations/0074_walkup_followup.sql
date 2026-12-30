-- 매표소 환불의 원장 정리 기록과 매표소 표의 배상 송금을 받는다(ADR-0690·0691, docs/data.md payment_ops_correction·compensation_transfer).
-- 검사는 받는 값을 넓히기만 하므로 옛 줄은 모두 맞는다. NOT VALID는 표를 훑지 않고 새 줄부터 지킨다(docs/devops.md §7.2).
ALTER TABLE "payment_ops_correction" DROP CONSTRAINT "payment_ops_correction_domain_check",
  ADD CONSTRAINT "payment_ops_correction_domain_check" CHECK ("payment_ops_correction"."domain" IN ('TICKET', 'GOODS', 'WALKUP')) NOT VALID;
--> statement-breakpoint
-- 매표소는 구매자를 모르므로 결제자 계정을 비운다
ALTER TABLE "compensation_transfer" ALTER COLUMN "account_id" DROP NOT NULL;
