// shop Drizzle 스키마(docs/data.md product·product_stock, BUILD_ORDER BAT-610 서버 잔여).
// 표의 정본은 migrations/0014_shop.sql이다.
import { sql } from 'drizzle-orm';
import { type AnyPgColumn, boolean, check, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

const at = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export const product = pgTable(
  'product',
  {
    id: uuid('id').primaryKey(),
    promoterId: uuid('promoter_id').notNull(),
    type: text('type').notNull(),
    schemaVersion: integer('schema_version').notNull().default(1),
    name: text('name').notNull(),
    status: text('status').notNull().default('DRAFT'),
    price: integer('price').notNull(),
    shippingFee: integer('shipping_fee'),
    returnShippingFee: integer('return_shipping_fee'),
    returnAddress: text('return_address'),
    limitedQty: integer('limited_qty'),
    transferable: boolean('transferable').notNull().default(false),
    ticketLinked: boolean('ticket_linked').notNull().default(false),
    linkedEventId: uuid('linked_event_id'),
    fulfillments: text('fulfillments').array().notNull(),
    saleStartsAt: at('sale_starts_at'),
    saleEndsAt: at('sale_ends_at'),
    commissionRateBp: integer('commission_rate_bp'),
    attributes: jsonb('attributes').$type<Record<string, unknown>>().notNull().default({}),
    version: integer('version').notNull().default(1),
    publishedAt: at('published_at'),
    updatedAt: at('updated_at').notNull(),
  },
  (t) => [
    check('product_status_check', sql`${t.status} in ('DRAFT', 'PUBLISHED', 'HIDDEN')`),
    check('product_price_check', sql`${t.price} >= 0`),
    check('product_ticket_link_check', sql`${t.ticketLinked} = (${t.linkedEventId} is not null)`),
    check('product_fulfillments_check', sql`cardinality(${t.fulfillments}) > 0`),
    check('product_version_check', sql`${t.version} >= 1`),
    index('product_promoter_updated_idx').on(t.promoterId, t.updatedAt, t.id),
    index('product_linked_event_idx').on(t.linkedEventId),
  ],
);

// 상품 유형 참조 표(ADR-0300 결정 1, docs/data.md product_type). 배포 때 넣는 행이고 처음 행은 MERCH·PARKING(판 1)이다.
// 파트너 상품 만들기·고치기가 core_app으로 읽는다(core_partner는 읽지 않는다)
export const productType = pgTable(
  'product_type',
  {
    code: text('code').primaryKey(),
    latestSchemaVersion: integer('latest_schema_version').notNull(),
    enabled: boolean('enabled').notNull().default(true),
  },
  (t) => [check('product_type_version_check', sql`${t.latestSchemaVersion} >= 1`)],
);

// 현장 수령 시간대(docs/data.md pickup_slot, ADR-0301 결정 4). 파트너가 상품을 저장할 때 core_partner로 쓴다(ADR-0646, 마이그레이션 0163)
export const pickupSlot = pgTable(
  'pickup_slot',
  {
    id: uuid('id').primaryKey(),
    productId: uuid('product_id')
      .notNull()
      .references(() => product.id, { onDelete: 'cascade' }),
    eventId: uuid('event_id').notNull(),
    startsAt: at('starts_at').notNull(),
    endsAt: at('ends_at').notNull(),
    ticketHoldersOnly: boolean('ticket_holders_only').notNull().default(false),
  },
  (t) => [check('pickup_slot_window_check', sql`${t.endsAt} > ${t.startsAt}`), index('pickup_slot_product_idx').on(t.productId, t.eventId, t.endsAt)],
);

export const productStock = pgTable(
  'product_stock',
  {
    productId: uuid('product_id')
      .primaryKey()
      .references(() => product.id, { onDelete: 'cascade' }),
    stock: integer('stock').notNull(),
    updatedAt: at('updated_at').notNull(),
  },
  (t) => [check('product_stock_stock_check', sql`${t.stock} >= 0`)],
);

// 굿즈·부가 상품 주문(docs/data.md merch_order·merch_order_item, settlement §4.5, ADR-0300 결정 9).
// 팬 주문(POST /v1/shop/orders·/v1/tickets/{ticketId}/addons)이 만들고, 명단·상품 정산서 원천으로도 읽는다.
// account_id·fulfillment·amount·stock_reserved_until은 BAT-610 시험 행에 값이 없어 NULL을 허용한다(새 주문은 늘 채운다).
export const merchOrder = pgTable(
  'merch_order',
  {
    id: uuid('id').primaryKey(),
    /** 표시·CS·문의 orderRef가 함께 쓰는 주문번호(ADR-0396). 옛 코드가 넣는 행은 null일 수 있다 */
    orderNumber: text('order_number'),
    accountId: uuid('account_id'),
    promoterId: uuid('promoter_id').notNull(),
    eventId: uuid('event_id'),
    fulfillment: text('fulfillment'),
    status: text('status').notNull().default('CREATED'),
    amount: integer('amount'),
    stockReservedUntil: at('stock_reserved_until'),
    pg: text('pg'),
    paymentId: uuid('payment_id'),
    pgStore: text('pg_store').notNull(),
    /** 구매자가 결제대금예치를 골랐다. 결제한 뒤 결제사에서 읽어 채운다(0161, ADR-0632) */
    escrow: boolean('escrow').notNull().default(false),
    escrowCheckedAt: at('escrow_checked_at'),
    /** 예치 거래를 다시 볼 때 */
    escrowNextAt: at('escrow_next_at'),
    shippingFee: integer('shipping_fee').notNull().default(0),
    consentVersion: text('consent_version'),
    recipientName: text('recipient_name'),
    recipientPhone: text('recipient_phone'),
    deliveryAddress: text('delivery_address'),
    pickupSlotId: uuid('pickup_slot_id').references(() => pickupSlot.id),
    paidAt: at('paid_at'),
    purchaseConfirmedAt: at('purchase_confirmed_at'),
    orderedAt: at('ordered_at').notNull(),
  },
  (t) => [
    check('merch_order_status_check', sql`${t.status} in ('CREATED', 'AWAITING_DEPOSIT', 'PAID', 'EXPIRED', 'FAILED')`),
    check('merch_order_pg_check', sql`${t.pg} in ('TOSS', 'PORTONE', 'SIMULATOR')`),
    check('merch_order_pg_store_check', sql`${t.pgStore} in ('STANDARD', 'ESCROW')`),
    check('merch_order_shipping_fee_check', sql`${t.shippingFee} >= 0`),
    check('merch_order_fulfillment_check', sql`${t.fulfillment} in ('DELIVERY', 'PICKUP', 'WALLET')`),
    check('merch_order_amount_check', sql`${t.amount} >= 0`),
    check('merch_order_pickup_slot_check', sql`(${t.fulfillment} = 'PICKUP') = (${t.pickupSlotId} is not null)`),
    index('merch_order_pickup_slot_idx').on(t.pickupSlotId).where(sql`${t.pickupSlotId} is not null`),
    index('merch_order_promoter_event_idx').on(t.promoterId, t.eventId, t.orderedAt),
    // 만료 작업의 DB 쓸기(결제 전 주문, ADR-0300 결정 9)와 팬 주문 목록(최근 순)
    index('merch_order_reserved_idx').on(t.stockReservedUntil).where(sql`${t.status} = 'CREATED'`),
    // 입금 기한 + 10분 만료 작업(ADR-0314)
    index('merch_order_deposit_due_idx').on(t.stockReservedUntil).where(sql`${t.status} = 'AWAITING_DEPOSIT'`),
    // 하루 안의 결제 완료 소식(ADR-0681)
    index('merch_order_paid_idx').on(t.paidAt).where(sql`${t.status} = 'PAID'`),
    // 구매 확정을 기다리는 주문(ADR-0632)
    index('merch_order_escrow_due_idx').on(t.escrowNextAt).where(sql`${t.pgStore} = 'ESCROW' and ${t.status} = 'PAID' and ${t.purchaseConfirmedAt} is null and (${t.escrow} or ${t.escrowCheckedAt} is null)`),
    index('merch_order_account_idx').on(t.accountId, t.orderedAt, t.id),
    // 주문번호 유일성(ADR-0396 결정 1). null은 여러 행이어도 된다(N-1 호환)
    uniqueIndex('merch_order_order_number_uq').on(t.orderNumber),
  ],
);

export const merchOrderItem = pgTable(
  'merch_order_item',
  {
    id: uuid('id').primaryKey(),
    orderId: uuid('order_id').notNull().references(() => merchOrder.id, { onDelete: 'cascade' }),
    promoterId: uuid('promoter_id').notNull(),
    eventId: uuid('event_id'),
    productId: uuid('product_id').notNull(),
    productName: text('product_name').notNull(),
    quantity: integer('quantity').notNull(),
    unitAmount: integer('unit_amount').notNull(),
    commissionRateBp: integer('commission_rate_bp').notNull(),
    status: text('status').notNull().default('READY'),
    fulfillment: text('fulfillment').notNull(),
    seatLabel: text('seat_label'),
    ticketLinked: boolean('ticket_linked').notNull().default(false),
    shippedAt: at('shipped_at'),
    deliveredAt: at('delivered_at'),
    pickedUpAt: at('picked_up_at'),
    returnRequestedAt: at('return_requested_at'),
    returnResolvedAt: at('return_resolved_at'),
    /** 판매자가 등록한 송장(배송, I3) */
    trackingNo: text('tracking_no'),
    /** 반품 사유(CHANGE_OF_MIND·DEFECT_OR_MISMATCH, I7~I10) */
    returnReason: text('return_reason'),
    /** 반품 송장(선택) */
    returnTrackingNo: text('return_tracking_no'),
    /** 판매자 도착 확인(I11) */
    returnReceivedAt: at('return_received_at'),
    /** 판매자 거절 사유(I13) */
    rejectReason: text('reject_reason'),
    /** 요청할 때 정한 반품 배송비(0156, ADR-0539) */
    returnFee: integer('return_fee'),
    /** CS가 반품을 인정한 때, 도착 확인이 늦어 CS에 넘긴 때(0156, ADR-0628) */
    returnAcceptedAt: at('return_accepted_at'),
    returnCaseAt: at('return_case_at'),
    /** 상품 정산 기준일(POL-039 ②) */
    settleEligibleAt: at('settle_eligible_at'),
    /** 들어간 상품 정산서 */
    statementId: uuid('statement_id'),
    refundedAmount: integer('refunded_amount').notNull().default(0),
    eventEndsAt: at('event_ends_at'),
    optionSnapshot: jsonb('option_snapshot').$type<Record<string, unknown>>(),
    linkedTicketId: uuid('linked_ticket_id'),
    /** 딸린 표가 입장 시작 전에 취소·무효가 된 때(0200, ADR-0674) */
    linkedTicketEndedAt: at('linked_ticket_ended_at'),
    cancelReason: text('cancel_reason'),
  },
  (t) => [
    check('merch_order_item_status_check', sql`${t.status} in ('READY', 'SHIPPED', 'DELIVERED', 'PICKED_UP', 'LOCKED', 'RETURN_REQUESTED', 'RETURN_RECEIVED', 'DISPUTED', 'CANCELLED', 'REFUNDED')`),
    check('merch_order_item_fulfillment_check', sql`${t.fulfillment} in ('DELIVERY', 'PICKUP', 'WALLET')`),
    check('merch_order_item_quantity_check', sql`${t.quantity} > 0`),
    check('merch_order_item_amount_check', sql`${t.unitAmount} >= 0 and ${t.refundedAmount} >= 0`),
    check('merch_order_item_commission_check', sql`${t.commissionRateBp} >= 0 and ${t.commissionRateBp} <= 10000`),
    index('merch_order_item_promoter_event_idx').on(t.promoterId, t.eventId),
    index('merch_order_item_order_idx').on(t.orderId),
    index('merch_order_item_linked_ticket_idx').on(t.linkedTicketId),
    // 표가 끝났는데 아직 환급하지 않은 부가 상품(0201, ADR-0674)
    // 아직 상품 정산서에 들지 않은 항목(정산 대기 금액·주마다의 계산, 0096, ADR-0538)
    // 다른 주문에 쓴 송장인지 찾는다(0165, ADR-0649)
    // 하루 안의 반품 요청(ADR-0682)
    index('merch_order_item_return_requested_idx').on(t.returnRequestedAt).where(sql`${t.returnRequestedAt} is not null`),
    // 하루 안의 발송 소식(ADR-0681)
    index('merch_order_item_shipped_idx').on(t.shippedAt).where(sql`${t.trackingNo} is not null`),
    index('merch_order_item_tracking_idx').on(t.promoterId, t.trackingNo).where(sql`${t.trackingNo} is not null`),
    index('merch_order_item_unsettled_idx').on(t.promoterId, t.orderId).where(sql`${t.statementId} is null`),
    check('merch_order_item_cancel_reason_check', sql`${t.cancelReason} in ('UNCLAIMED', 'USER_CANCEL', 'EVENT_CANCELLED', 'TICKET_CANCELLED', 'SELLER_UNAVAILABLE')`),
    check('merch_order_item_return_reason_check', sql`${t.returnReason} in ('CHANGE_OF_MIND', 'DEFECT_OR_MISMATCH')`),
    check('merch_order_item_return_fee_check', sql`${t.returnFee} is null or ${t.returnFee} >= 0`),
    index('merch_order_item_return_open_idx').on(t.orderId).where(sql`${t.status} in ('RETURN_RECEIVED', 'DISPUTED')`),
    index('merch_order_item_return_resolved_idx').on(t.returnResolvedAt).where(sql`${t.returnResolvedAt} is not null`),
    // 도착 확인이 늦은 반품 찾기(ADR-0628)
    index('merch_order_item_return_idx').on(t.returnRequestedAt).where(sql`${t.status} = 'RETURN_REQUESTED'`),
  ],
);

// 굿즈 주문의 결제 시도(ADR-0300 결정 5). 주문마다 READY 하나·ACCEPTED 하나(부분 유일 인덱스)
export const merchPaymentAttempt = pgTable(
  'merch_payment_attempt',
  {
    id: uuid('id').primaryKey(),
    orderId: uuid('order_id').notNull().references(() => merchOrder.id, { onDelete: 'cascade' }),
    attemptNo: integer('attempt_no').notNull(),
    pg: text('pg').notNull(),
    payMethod: text('pay_method'),
    status: text('status').notNull(),
    createdAt: at('created_at').notNull(),
    acceptedAt: at('accepted_at'),
  },
  (t) => [
    check('merch_payment_attempt_status_check', sql`${t.status} in ('READY', 'ACCEPTED', 'SUPERSEDED', 'EXPIRED', 'FAILED')`),
    check('merch_payment_attempt_pg_check', sql`${t.pg} in ('TOSS', 'PORTONE', 'SIMULATOR')`),
    check('merch_payment_attempt_no_check', sql`${t.attemptNo} >= 1`),
    uniqueIndex('merch_payment_attempt_order_no_uq').on(t.orderId, t.attemptNo),
    uniqueIndex('merch_payment_attempt_ready_uq').on(t.orderId).where(sql`${t.status} = 'READY'`),
    uniqueIndex('merch_payment_attempt_accepted_uq').on(t.orderId).where(sql`${t.status} = 'ACCEPTED'`),
  ],
);

// 승인 명령 작업(ADR-0300 결정 5·6). 결과를 반영하는 트랜잭션이 지운다. 결제 참조는 행과 함께 사라지고 로그에 싣지 않는다
export const merchConfirmJob = pgTable(
  'merch_confirm_job',
  {
    orderId: uuid('order_id')
      .primaryKey()
      .references(() => merchOrder.id, { onDelete: 'cascade' }),
    attemptId: uuid('attempt_id').notNull(),
    attemptNo: integer('attempt_no').notNull(),
    pg: text('pg').notNull(),
    paymentRef: jsonb('payment_ref').$type<Record<string, string>>().notNull(),
    amount: integer('amount').notNull(),
    authenticatedAt: at('authenticated_at').notNull(),
    sent: boolean('sent').notNull().default(false),
    tries: integer('tries').notNull().default(0),
    nextAt: at('next_at').notNull(),
  },
  (t) => [index('merch_confirm_job_next_idx').on(t.nextAt)],
);

// 굿즈 결제 취소 요청(ADR-0301 결정 5, ADR-0315). ID가 결제 취소 ID(결제사 멱등키 cancel-{ID})다
export const merchRefund = pgTable(
  'merch_refund',
  {
    id: uuid('id').primaryKey(),
    orderId: uuid('order_id').notNull().references(() => merchOrder.id, { onDelete: 'cascade' }),
    itemIds: uuid('item_ids').array().notNull(),
    amount: integer('amount').notNull(),
    /** 환급액에서 뺀 반품 배송비와, 그 돈을 실은 상품 정산서(0156, ADR-0539) */
    returnFee: integer('return_fee').notNull().default(0),
    returnFeeStatementId: uuid('return_fee_statement_id'),
    /** 끝난 반품 환급이 법정 기한을 넘겼는지 본 때(0159, ADR-0630) */
    lateCheckedAt: at('late_checked_at'),
    reason: text('reason').notNull(),
    status: text('status').notNull(),
    /** UNCLAIMED(미수령)·USER_CANCEL(구매자 취소)·RETURN(반품)·SYSTEM(회차·표 취소, 판매자 공급 곤란, 0171). 0030 이전 행은 UNCLAIMED다 */
    kind: text('kind').notNull().default('UNCLAIMED'),
    /** 다시 부른 횟수(처음 요청 안의 호출은 세지 않는다) */
    attempts: integer('attempts').notNull().default(0),
    /** 계좌 값 없이 이름표만 둔다(REFUND_ACCOUNT_REQUIRED·PG_REJECTED·RETRY_EXHAUSTED) */
    failReason: text('fail_reason'),
    /** 계좌를 기다리기 시작한 시각(있으면 자동 재시도를 멈춘다) */
    accountRequiredAt: at('account_required_at'),
    /** 이 행을 대신한 새 환급 행(계좌 다시 받기, ADR-0316 결정 5). 옛 행은 REJECTED 그대로다 */
    replacesRefundId: uuid('replaces_refund_id').references((): AnyPgColumn => merchRefund.id, { onDelete: 'set null' }),
    nextAt: at('next_at'),
    alerted: boolean('alerted').notNull().default(false),
    createdAt: at('created_at').notNull(),
    updatedAt: at('updated_at').notNull(),
  },
  (t) => [
    check('merch_refund_status_check', sql`${t.status} in ('REQUESTED', 'CANCEL_PENDING', 'CANCELLED', 'REJECTED')`),
    check('merch_refund_kind_check', sql`${t.kind} in ('UNCLAIMED', 'USER_CANCEL', 'RETURN', 'SYSTEM')`),
    check('merch_refund_amount_check', sql`${t.amount} > 0`),
    check('merch_refund_return_fee_check', sql`${t.returnFee} >= 0 and (${t.returnFee} = 0 or ${t.kind} = 'RETURN')`),
    index('merch_refund_return_idx').on(t.updatedAt).where(sql`${t.kind} = 'RETURN'`),
    index('merch_refund_late_idx').on(t.updatedAt).where(sql`${t.kind} = 'RETURN' and ${t.status} = 'CANCELLED' and ${t.lateCheckedAt} is null`),
    index('merch_refund_return_fee_idx').on(t.updatedAt).where(sql`${t.returnFee} > 0 and ${t.returnFeeStatementId} is null and ${t.status} = 'CANCELLED'`),
    check('merch_refund_attempts_check', sql`${t.attempts} >= 0`),
    check('merch_refund_replaces_check', sql`${t.replacesRefundId} is null or ${t.replacesRefundId} <> ${t.id}`),
    index('merch_refund_due_idx').on(t.nextAt).where(sql`${t.status} in ('REQUESTED', 'CANCEL_PENDING')`),
    index('merch_refund_order_idx').on(t.orderId),
    // 끝난 환급을 끝난 차례로 훑기(계산 뒤 환급 미수금, 0096, ADR-0538)
    index('merch_refund_settled_idx').on(t.updatedAt, t.id).where(sql`${t.status} = 'CANCELLED'`),
    index('merch_refund_kind_due_idx').on(t.kind, t.nextAt).where(sql`${t.status} in ('REQUESTED', 'CANCEL_PENDING')`),
    // 옛 행 하나는 새 행 하나로만 대신한다(계좌 다시 받기를 두 번 눌러도 새 행이 둘이 되지 않는다)
    uniqueIndex('merch_refund_replaces_uq').on(t.replacesRefundId).where(sql`${t.replacesRefundId} is not null`),
  ],
);

// 항목 하나에 진행 중인 환급 하나(ADR-0315). 끝난 환급은 resolved_at을 채워 같은 항목의 다음 환급을 받는다
export const merchRefundItem = pgTable(
  'merch_refund_item',
  {
    refundId: uuid('refund_id')
      .notNull()
      .references(() => merchRefund.id, { onDelete: 'cascade' }),
    itemId: uuid('item_id')
      .notNull()
      .references(() => merchOrderItem.id, { onDelete: 'cascade' }),
    resolvedAt: at('resolved_at'),
  },
  (t) => [
    uniqueIndex('merch_refund_item_active_uq').on(t.itemId).where(sql`${t.resolvedAt} is null`),
    index('merch_refund_item_refund_idx').on(t.refundId),
  ],
);

/**
 * 운영 결제 도구 2·3의 굿즈 환불 원장 기록(0085, FEAT-payment-ops-tools-2026-12-18, ADR-0477, docs/data.md merch_refund_op).
 * approval_id가 멱등키다. 원문·개인정보·사유 글은 두지 않는다
 */
export const merchRefundOp = pgTable(
  'merch_refund_op',
  {
    approvalId: uuid('approval_id').primaryKey(),
    kind: text('kind').notNull(),
    refundId: uuid('refund_id').notNull(),
    orderId: uuid('order_id').notNull(),
    cancellationId: uuid('cancellation_id').notNull(),
    amount: integer('amount').notNull(),
    attempt: integer('attempt').notNull(),
    requestedBy: text('requested_by'),
    approvedBy: text('approved_by'),
    result: jsonb('result').notNull(),
    createdAt: at('created_at').notNull(),
  },
  (t) => [
    check('merch_refund_op_kind_check', sql`${t.kind} in ('REFUND_RESEND', 'REFUND_CONFIRM')`),
    check('merch_refund_op_amount_check', sql`${t.amount} > 0`),
    check('merch_refund_op_attempt_check', sql`${t.attempt} >= 0 and ${t.attempt} <= 3`),
  ],
);
