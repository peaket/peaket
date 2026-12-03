-- LCH-150 G-12: 후기 쓰기·신고의 Idempotency-Key 서버 저장(ADR-0402 결정 4, docs/api/guidelines.md §4).
-- 멱등 작업 둘(CREATE_REVIEW·CREATE_REVIEW_REPORT)을 idempotency_record 작업 목록(CHECK)과 팬 경로 역할 core_app의 행 보안 정책에 더한다(ADR-0337 결정 1).
-- 표·칸·권한은 바꾸지 않는다. 다른 역할(core_partner·core_ops)의 정책은 그대로다.
ALTER TABLE "idempotency_record" DROP CONSTRAINT IF EXISTS "idempotency_record_operation_check";
--> statement-breakpoint
ALTER TABLE "idempotency_record" ADD CONSTRAINT "idempotency_record_operation_check" CHECK ("idempotency_record"."operation" in ('CREATE_PRODUCTION', 'CREATE_PRODUCTION_EVENT', 'CREATE_MERCH_ORDER', 'START_MERCH_PAYMENT', 'ACCEPT_MERCH_PAYMENT', 'CREATE_TICKET_ADDON', 'CANCEL_MERCH_ORDER', 'RETURN_MERCH_ORDER', 'SHOP_CANCEL_REFUND_ACCOUNT', 'CREATE_OPS_PROMOTER', 'CREATE_OPS_PROMOTER_CONTRACT_CHANGE', 'CREATE_APPEAL', 'CREATE_INQUIRY', 'CREATE_INQUIRY_MESSAGE', 'CREATE_PARTNER_SELLER_PROFILE_CHANGE', 'CREATE_REVIEW', 'CREATE_REVIEW_REPORT')) NOT VALID;
--> statement-breakpoint
ALTER TABLE "idempotency_record" VALIDATE CONSTRAINT "idempotency_record_operation_check";
--> statement-breakpoint
DROP POLICY IF EXISTS "idempotency_record_app_read" ON "idempotency_record";
--> statement-breakpoint
CREATE POLICY "idempotency_record_app_read" ON "idempotency_record" FOR SELECT TO core_app
  USING ("operation" IN ('CREATE_MERCH_ORDER', 'START_MERCH_PAYMENT', 'ACCEPT_MERCH_PAYMENT', 'CREATE_TICKET_ADDON', 'CANCEL_MERCH_ORDER', 'RETURN_MERCH_ORDER', 'SHOP_CANCEL_REFUND_ACCOUNT', 'CREATE_APPEAL', 'CREATE_INQUIRY', 'CREATE_INQUIRY_MESSAGE', 'CREATE_REVIEW', 'CREATE_REVIEW_REPORT'));
--> statement-breakpoint
DROP POLICY IF EXISTS "idempotency_record_app_insert" ON "idempotency_record";
--> statement-breakpoint
CREATE POLICY "idempotency_record_app_insert" ON "idempotency_record" FOR INSERT TO core_app
  WITH CHECK ("operation" IN ('CREATE_MERCH_ORDER', 'START_MERCH_PAYMENT', 'ACCEPT_MERCH_PAYMENT', 'CREATE_TICKET_ADDON', 'CANCEL_MERCH_ORDER', 'RETURN_MERCH_ORDER', 'SHOP_CANCEL_REFUND_ACCOUNT', 'CREATE_APPEAL', 'CREATE_INQUIRY', 'CREATE_INQUIRY_MESSAGE', 'CREATE_REVIEW', 'CREATE_REVIEW_REPORT'));
--> statement-breakpoint
DROP POLICY IF EXISTS "idempotency_record_app_update" ON "idempotency_record";
--> statement-breakpoint
CREATE POLICY "idempotency_record_app_update" ON "idempotency_record" FOR UPDATE TO core_app
  USING ("operation" IN ('CREATE_MERCH_ORDER', 'START_MERCH_PAYMENT', 'ACCEPT_MERCH_PAYMENT', 'CREATE_TICKET_ADDON', 'CANCEL_MERCH_ORDER', 'RETURN_MERCH_ORDER', 'SHOP_CANCEL_REFUND_ACCOUNT', 'CREATE_APPEAL', 'CREATE_INQUIRY', 'CREATE_INQUIRY_MESSAGE', 'CREATE_REVIEW', 'CREATE_REVIEW_REPORT'))
  WITH CHECK ("operation" IN ('CREATE_MERCH_ORDER', 'START_MERCH_PAYMENT', 'ACCEPT_MERCH_PAYMENT', 'CREATE_TICKET_ADDON', 'CANCEL_MERCH_ORDER', 'RETURN_MERCH_ORDER', 'SHOP_CANCEL_REFUND_ACCOUNT', 'CREATE_APPEAL', 'CREATE_INQUIRY', 'CREATE_INQUIRY_MESSAGE', 'CREATE_REVIEW', 'CREATE_REVIEW_REPORT'));
