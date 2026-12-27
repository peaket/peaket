-- 답을 잃은 파트너 쓰기 넷을 다시 보내도 한 번만 처리하게 한다(ADR-0616, docs/api/guidelines.md §4): 웹훅 등록·비밀 재발급, 공연 이미지 올리기, 판매 승인 요청.
-- 멱등 작업 넷을 idempotency_record 작업 목록(CHECK)과 파트너 역할 core_partner의 행 보안 정책에 더한다(ADR-0337 결정 1). 다른 역할의 정책과 권한은 그대로다.
-- 넓히기만 하므로 옛 줄은 모두 새 검사를 만족한다. 표를 잠그고 훑지 않게 NOT VALID로 더하고 검증은 0153이 따로 한다(docs/devops.md §7.2).
ALTER TABLE "idempotency_record" DROP CONSTRAINT IF EXISTS "idempotency_record_operation_check";
--> statement-breakpoint
ALTER TABLE "idempotency_record" ADD CONSTRAINT "idempotency_record_operation_check" CHECK ("idempotency_record"."operation" in ('CREATE_PRODUCTION', 'CREATE_PRODUCTION_EVENT', 'CREATE_MERCH_ORDER', 'START_MERCH_PAYMENT', 'ACCEPT_MERCH_PAYMENT', 'CREATE_TICKET_ADDON', 'CANCEL_MERCH_ORDER', 'RETURN_MERCH_ORDER', 'SHOP_CANCEL_REFUND_ACCOUNT', 'CREATE_OPS_PROMOTER', 'CREATE_OPS_PROMOTER_CONTRACT_CHANGE', 'CREATE_APPEAL', 'CREATE_INQUIRY', 'CREATE_INQUIRY_MESSAGE', 'CREATE_PARTNER_SELLER_PROFILE_CHANGE', 'CREATE_REVIEW', 'CREATE_REVIEW_REPORT', 'CREATE_PARTNER_PRODUCT', 'CREATE_PARTNER_WEBHOOK', 'ROTATE_PARTNER_WEBHOOK_SECRET', 'UPLOAD_PRODUCTION_IMAGE', 'REQUEST_SALE_REVIEW')) NOT VALID;
--> statement-breakpoint
DROP POLICY IF EXISTS "idempotency_record_partner_read" ON "idempotency_record";
--> statement-breakpoint
CREATE POLICY "idempotency_record_partner_read" ON "idempotency_record" FOR SELECT TO core_partner
  USING ("operation" IN ('CREATE_PRODUCTION', 'CREATE_PRODUCTION_EVENT', 'CREATE_PARTNER_SELLER_PROFILE_CHANGE', 'CREATE_PARTNER_PRODUCT', 'CREATE_PARTNER_WEBHOOK', 'ROTATE_PARTNER_WEBHOOK_SECRET', 'UPLOAD_PRODUCTION_IMAGE', 'REQUEST_SALE_REVIEW') AND "tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
DROP POLICY IF EXISTS "idempotency_record_partner_insert" ON "idempotency_record";
--> statement-breakpoint
CREATE POLICY "idempotency_record_partner_insert" ON "idempotency_record" FOR INSERT TO core_partner
  WITH CHECK ("operation" IN ('CREATE_PRODUCTION', 'CREATE_PRODUCTION_EVENT', 'CREATE_PARTNER_SELLER_PROFILE_CHANGE', 'CREATE_PARTNER_PRODUCT', 'CREATE_PARTNER_WEBHOOK', 'ROTATE_PARTNER_WEBHOOK_SECRET', 'UPLOAD_PRODUCTION_IMAGE', 'REQUEST_SALE_REVIEW') AND "tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
DROP POLICY IF EXISTS "idempotency_record_partner_update" ON "idempotency_record";
--> statement-breakpoint
CREATE POLICY "idempotency_record_partner_update" ON "idempotency_record" FOR UPDATE TO core_partner
  USING ("operation" IN ('CREATE_PRODUCTION', 'CREATE_PRODUCTION_EVENT', 'CREATE_PARTNER_SELLER_PROFILE_CHANGE', 'CREATE_PARTNER_PRODUCT', 'CREATE_PARTNER_WEBHOOK', 'ROTATE_PARTNER_WEBHOOK_SECRET', 'UPLOAD_PRODUCTION_IMAGE', 'REQUEST_SALE_REVIEW') AND "tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK ("operation" IN ('CREATE_PRODUCTION', 'CREATE_PRODUCTION_EVENT', 'CREATE_PARTNER_SELLER_PROFILE_CHANGE', 'CREATE_PARTNER_PRODUCT', 'CREATE_PARTNER_WEBHOOK', 'ROTATE_PARTNER_WEBHOOK_SECRET', 'UPLOAD_PRODUCTION_IMAGE', 'REQUEST_SALE_REVIEW') AND "tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);
