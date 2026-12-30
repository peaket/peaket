// purchase DB의 주문 표(docs/data.md §2 ERD purchase_order·order_item·order_event·order_idempotency·payment_attempt와 §4 '주문 표 마이그레이션',
// docs/features/payment.md §3 '주문 저장소의 첫 구현', BUILD_ORDER PRF-160, ADR-0113·0114). 처음 주문 표는 0003_order_tables.sql이고,
// 아래 목록처럼 뒤 마이그레이션이 표·칸을 더한다(이 파일은 주문 쪽 표의 지금 모양을 적는다).
// - 주문 표는 나누지 않는다(ADR-0114). 쓰기가 많은 purchase_order에는 새 인덱스를 두지 않는다(data.md §5.1). 예외는 0004의 hold_id 유일 인덱스
//   (한 홀드에 주문 하나를 DB가 정한다, BUILD_ORDER PRF-161)와 0011의 열린 주문 부분 인덱스(구매 세션이 끝났을 때 그 세션의 열린 주문을 찾는다, BUILD_ORDER PRF-172)다.
// - order_event의 occurred_at BRIN 인덱스(매일 검사가 '전날 이력'을 찾는다, autosummarize = on), 상태 이력 지연 제약 트리거(order_status_has_event)와
//   Outbox 부모 표는 마이그레이션 SQL에만 손으로 적었다(Drizzle 표 정의로 적을 수 없다).
// - 결제 접수(PRF-162)는 0005로 결제 시도의 결제 참조 칸 다섯, 주문의 판 번호 seat_gen, Saga 작업 표 order_saga_job을 더했다(data.md §4 여섯 번째 마이그레이션).
//   Saga 1단계(PRF-165)는 0006으로 주문의 실패 사유 failure_reason, order_saga_job.step CHECK(RESERVE·CONFIRM·RELEASE)와 승인 명령 보낸 시각 confirm_sent_at을 더했다
//   (data.md §4 일곱 번째 마이그레이션, RELEASE·confirm_sent_at은 2026-11-05 리뷰 H1·M4).
//   결제 결과 반영(PRF-163)은 0007로 발권 재시도 큐 ticket_issue_job을 더했다(data.md §4 여덟 번째 마이그레이션).
//   주문 기준 되살리기(PRF-167)는 0008로 주문의 묶은 시각 pinned_at을 더했다(data.md §4 아홉 번째 마이그레이션).
//   발권 호출과 재시도 큐(PRF-170)는 0009로 ticket_issue_job에 임대 lease_until, ISSUE_DELAYED를 낸 시각 delayed_at, 발권 기한 넘김 신호를 낸 시각 overdue_at을
//   더했다(data.md §4 열 번째 마이그레이션). 셋 다 널 허용이고 새 인덱스는 두지 않는다(큐 행은 승인 뒤 발권까지만 남아 적다).
//   결제 결과 당기기(PRF-171, ADR-0140)는 0010으로 order_saga_job.step CHECK에 AWAIT(승인 명령 접수 뒤 결과 기다림)를 더하고 다음 점검 시각 pull_next_at을
//   더했다(널 허용, 새 인덱스 없음. 작업 표는 진행 중 주문만 남아 작다, data.md §5.1).
// - drizzle-kit이 이 파일을 읽으므로 도메인 파일을 가져오지 않는다(도메인 → inventory 공개 면 → Nest 모듈까지 끌려 온다).
//   상태 목록은 도메인 상수 ORDER_STATUSES와 같은 차례로 글로 적는다(inventory schema.ts의 seat_sale 상태 목록과 같은 방식).
import { idempotencyRecordTable } from '@peaket/platform';
import type { RefundFeeBand } from '@peaket/validation/refund-fee';
import { sql } from 'drizzle-orm';
import { bigint, boolean, check, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

const at = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

/** 주문 상태 열세 값의 CHECK 목록(domain/order.ts ORDER_STATUSES와 같은 값·차례) */
const STATUS_LIST = sql.raw(
  "'CREATED', 'AUTHENTICATED', 'ACCEPTED', 'RESERVED', 'AWAITING_DEPOSIT', 'APPROVED', 'UNKNOWN', 'CONFIRMED', 'FAILED', 'COMPENSATED', 'PARTIALLY_REFUNDED', 'REFUNDED', 'EXPIRED'",
);

export const purchaseOrder = pgTable(
  'purchase_order',
  {
    // UUIDv7(시간순, 부르는 쪽이 만든다)
    id: uuid('id').primaryKey(),
    accountId: uuid('account_id').notNull(),
    eventId: uuid('event_id').notNull(),
    status: text('status').notNull(),
    // 예매번호(KST 날짜 8자리 + 5자리, ADR-0388). 옛 주문·번호 없이 만든 시험 주문은 null
    bookingNo: text('booking_no'),
    // 서버가 계산한 금액(원)
    amount: integer('amount').notNull(),
    // 상태 이력 order_event의 마지막 번호. 주문 전이 함수가 상태를 바꾸는 UPDATE에서 1 올린다(ADR-0113)
    eventSeq: integer('event_seq').notNull(),
    // 반영한 마지막 결제 사건 순번(ADR-0146 결정 2)
    paymentEventSeq: bigint('payment_event_seq', { mode: 'number' }).notNull().default(0),
    // 예매자 성명·휴대폰 번호. 탈퇴 회원은 보존 스키마로 옮기고 비우므로 널을 허용한다(data.md §6)
    buyerName: text('buyer_name'),
    buyerPhone: text('buyer_phone'),
    // 클라이언트 Idempotency-Key 사본(멱등 확인은 order_idempotency)
    idempotencyKey: text('idempotency_key').notNull(),
    consentVersion: text('consent_version').notNull(),
    seatAssignment: text('seat_assignment').notNull(),
    createdAt: at('created_at').notNull(),
    // 주문을 만든 홀드(한 홀드에 주문 하나, 겹치면 409 hold-already-ordered). 실패 해제·다시 만들기가 주문 기준으로 쓴다(마이그레이션 0004, BUILD_ORDER PRF-161)
    holdId: uuid('hold_id').notNull(),
    // 주문을 만든 구매 세션(입장 토큰 jti). 결제 시도·접수가 '이 구매 세션의 주문'을 가린다(0004, PRF-161. 사건에는 CREATED에만 싣는다)
    purchaseSessionId: text('purchase_session_id').notNull(),
    // 결제 접수 때 적은 좌석 Redis 다시 만들기 판 번호(회차 슬롯 읽기의 gen, 명세 accept). 접수 전에는 비어 있다(0005, PRF-162).
    // 판매 예약은 이 번호가 seat_rebuild의 지금 번호와 같을 때만 커밋한다(PRF-165)
    seatGen: integer('seat_gen'),
    // FAILED일 때만 채우는 실패 사유(0006, PRF-165). Saga 1단계의 SEAT_TAKEN|QUOTA_EXCEEDED|STALE_GEN|EXPIRED|STORE_GONE과 결제 쪽 사유(PRF-163).
    // 값 목록이 PRF-163에서 늘어나므로 CHECK를 두지 않는다. 주문 결과 조회(PRF-163)가 화면 문구를 고르는 데 쓴다
    failureReason: text('failure_reason'),
    // Saga 묶기가 OK인 뒤 적는 시각(0008, BUILD_ORDER PRF-167). 다시 만들기가 결제를 접수했고(ACCEPTED) 묶인 주문의 좌석을
    // 원장 만료 시각과 상관없이 되살리는 근거다(docs/features/seat-hold.md §6 '주문 기준 되살리기', K1). 묶기 전이면 비어 있다
    pinnedAt: at('pinned_at'),
    // 우선 구매 보류에서 만든 주문이면 그 권리 ID(0020, GAT-135). 결제 실패·만료 때 권리의 보류로 되돌리는 근거다
    priorityGrantId: uuid('priority_grant_id'),
    // 살 때 적용되던 판매자의 취소 공제율 구간(0063, ADR-0695). 비었으면 기본 공제표다. 뒤에 규칙이 바뀌어도 고치지 않는다
    refundFees: jsonb('refund_fees').$type<RefundFeeBand[]>(),
  },
  (t) => [
    // 한 홀드에 주문 하나(docs/data.md §5 '주문 생성'). 뒤 쪽 트랜잭션은 유일 확인에서 앞 쪽 커밋을 기다리고 23505로 끝난다
    uniqueIndex('purchase_order_hold_key').on(t.holdId),
    // 구매 세션이 끝났을 때 그 세션의 열린 주문을 찾는다(0011, ADR-0107 결정 2, BUILD_ORDER PRF-172). 조건을 두지 않는다:
    // status를 조건에 넣으면 상태를 바꾸는 UPDATE가 모두 HOT 갱신에서 빠져 쓰기 비용이 더 크다(data.md §5.1)
    index('purchase_order_session_idx').on(t.purchaseSessionId),
    // 탈퇴 참여자가 그 계정의 주문을 찾는다(탈퇴 참여자 마이그레이션 0028, ADR-0284, BUILD_ORDER PRF-169). 0011과 같은 까닭으로 조건을 두지 않는다:
    // account_id·id는 바뀌지 않아 HOT 갱신을 막지 않고 주문을 넣을 때 항목이 하나 는다(data.md §5.1 '탈퇴 참여자의 계정 주문 찾기')
    index('purchase_order_account_idx').on(t.accountId, t.id),
    // 예매번호는 UNIQUE(ADR-0388). null은 옛 주문·번호 없이 만든 시험 주문이라 여러 행이어도 된다
    uniqueIndex('purchase_order_booking_no_key').on(t.bookingNo),
    check('purchase_order_status_check', sql`${t.status} in (${STATUS_LIST})`),
    check('purchase_order_amount_check', sql`${t.amount} >= 0`),
    check('purchase_order_event_seq_check', sql`${t.eventSeq} >= 1`),
    check('purchase_order_payment_event_seq_check', sql`${t.paymentEventSeq} >= 0`),
    check('purchase_order_seat_assignment_check', sql`${t.seatAssignment} in ('PICK', 'AUTO')`),
    check('purchase_order_refund_fees_check', sql`jsonb_typeof(${t.refundFees}) = 'array'`),
  ],
);

/**
 * 예매 취소 한 건(docs/data.md order_cancellation, POL-032·POL-038, GAT-080).
 * (order_id, ticket_id)마다 VOIDED가 아닌 취소 1건만 둔다(환급이 끝난 REFUNDED도 자리를 차지한다). 같은 취소 ID의 재요청은 처음 결과를 그대로 돌려준다.
 */
export const orderCancellation = pgTable(
  'order_cancellation',
  {
    id: uuid('id').primaryKey(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => purchaseOrder.id),
    // 취소할 티켓(ticket-svc DB라 외래 키 없음)
    ticketId: uuid('ticket_id').notNull(),
    eventCancellationRequestId: uuid('event_cancellation_request_id'),
    fraudCaseId: uuid('fraud_case_id'),
    reason: text('reason').notNull(),
    approvalId: uuid('approval_id'),
    /** 승인 업무 종류(F-06-3, 0041). 같은 승인 ID의 다른 kind 재요청을 막는다 */
    approvalKind: text('approval_kind'),
    daysBefore: integer('days_before').notNull(),
    within24h: boolean('within_24h').notNull(),
    deductionBp: integer('deduction_bp').notNull(),
    deductionAmount: integer('deduction_amount').notNull(),
    refundAmount: integer('refund_amount').notNull(),
    status: text('status').notNull(),
    /**
     * 같은 취소 ID의 환급 시도 번호(BAT-425, ADR-0316, purchase 0030). 0은 첫 시도, 1~3 [가정]은 지연 환급 계좌를 다시 받은 시도다.
     * 결제사 멱등키 cancel-{id}·cancel-{id}-a{n}를 가른다. 다른 호출자(회차 취소·부정 예매·탈퇴)는 0 그대로다
     */
    refundAttempt: integer('refund_attempt').notNull().default(0),
    /** 입장 기록 마감 뒤 환급할 시각(REQUESTED만). 없으면 지금 환급 대상이다 */
    refundDueAt: at('refund_due_at'),
    /** 결제사 취소를 다시 시도한 횟수(REFUND_PENDING) */
    refundAttempts: integer('refund_attempts').notNull().default(0),
    /** 다음 재시도 시각(REFUND_PENDING). 없으면 곧 시도한다 */
    nextRefundAt: at('next_refund_at'),
    /** 재시도를 다 썼거나 업무 거절로 CS 처리함에 넘길 시각. 있으면 실행기가 건너뛴다 */
    refundFailedAt: at('refund_failed_at'),
    /** 마지막 실패 결과 코드(CANCELLED·PENDING·UNKNOWN·REJECTED). 비밀·계좌는 싣지 않는다 */
    refundLastError: text('refund_last_error'),
    createdAt: at('created_at').notNull(),
    statusChangedAt: at('status_changed_at').notNull(),
    /**
     * 마감 뒤 환급 전 입장 기록 대조에서 들어감·통과 스캔이 나온 가장 이른 시각(REQUESTED만, 0023, BAT-420 GAT-090, P-T19 ①).
     * 쓸 때 refund_due_at을 비워 실행기가 더 집지 않는다. 그 건은 CS 처리함 '이상 표시'가 처리한다
     */
    entryRecordedAt: at('entry_recorded_at'),
    /**
     * 이상 표시(FLAGGED) CS 건을 ops-svc가 2xx로 받은 시각(0025, 웨이브 끝 리뷰 S1). entry_recorded_at이 있는데 비어 있으면 환급 실행기가 다음 틱에 다시 연다
     */
    entryFlagOpenedAt: at('entry_flag_opened_at'),
    /** 회차 취소 확정 때(또는 전환에서 지거나 겹친 항목을 끝낼 때) 공제 차액 대상으로 정한 시각(0025, OPEN[45] ②, 웨이브 끝 리뷰 C2·S1) */
    deductionGapAt: at('deduction_gap_at'),
    /** 차액 대상으로 정한 회차 취소 요청(event_cancellation_request.id, 외래 키 없이 둔다) */
    deductionGapRequestId: uuid('deduction_gap_request_id'),
    /** 차액 CS 건(REFUND_FAILED·DEDUCTION_GAP)을 ops-svc가 2xx로 받은 시각. deduction_gap_at이 있는데 비어 있으면 일괄 환불 실행기 틱이 다시 연다 */
    deductionGapOpenedAt: at('deduction_gap_opened_at'),
    /**
     * 환급 실패 CS 건(REFUND_FAILED·REFUND)을 ops-svc가 2xx로 받은 시각(0026, 다시 보기 2 N2). 회차 취소 요청 ID가 없는 행만 쓴다(그 행은 일괄 환불 항목의
     * failure_case_opened_at이 맡는다). refund_failed_at이 있고 REFUND_PENDING인데 비어 있으면 마감 뒤 환급 실행기 틱 끝에 다시 연다
     */
    refundFailedOpenedAt: at('refund_failed_opened_at'),
    /**
     * 계좌 대기(0029, BUILD_ORDER GAT-090, docs/features/payment.md §6 '계좌 대기'): payment-svc가 REFUND_ACCOUNT_REQUIRED로 답한 시각(REFUND_PENDING만).
     * 있으면 환급 실행기가 집지 않고(next_refund_at 빔) 재시도 횟수·자동 정지 셈에 넣지 않는다. 계좌는 저장하지 않는다
     */
    refundAccountRequiredAt: at('refund_account_required_at'),
    /** CS '환불 대기'(REFUND_ACCOUNT_PENDING) 건을 ops-svc가 2xx로 받은 시각(0029). 계좌 대기 표시 없이 쓰지 않는다. 비어 있으면 마감 뒤 환급 실행기 틱 끝에 다시 연다 */
    refundAccountCaseOpenedAt: at('refund_account_case_opened_at'),
    /** 계좌 입력 요청을 보낸 횟수(0039, F-07-15 I-02). 첫 요청은 계좌 대기 틱, 그 뒤 영업일 10:00·7일마다 */
    refundAccountNoticeCount: integer('refund_account_notice_count').notNull().default(0),
    /** 다음 계좌 입력 요청 시각(0039). refund_account_required_at과 함께 쓴다 */
    refundAccountNoticeNextAt: at('refund_account_notice_next_at'),
    /** 마지막 계좌 다시 받기 요청의 Idempotency-Key(0031, BAT-425 RV-03). 계좌 원문이 아니다 */
    refundAccountIdemKey: uuid('refund_account_idem_key'),
    /** 그 키의 첫 답(REFUNDED·REFUND_PENDING·REFUND_ACCOUNT_REQUIRED·REJECTED, 0031, BAT-425 RV-03) */
    refundAccountAnswer: text('refund_account_answer'),
  },
  (t) => [
    uniqueIndex('order_cancellation_active_key')
      .on(t.orderId, t.ticketId)
      .where(sql`${t.status} <> 'VOIDED'`),
    index('order_cancellation_status_idx').on(t.status, t.createdAt),
    index('order_cancellation_refund_due_idx')
      .on(t.nextRefundAt)
      .where(sql`${t.status} = 'REFUND_PENDING' and ${t.refundFailedAt} is null`),
    check('order_cancellation_reason_check', sql`${t.reason} in ('USER', 'EVENT_CANCELLED', 'EVENT_POSTPONED', 'ACCOUNT_WITHDRAWAL', 'EXCEPTION', 'MINOR_CONTRACT_CANCEL', 'FRAUD')`),
    check('order_cancellation_status_check', sql`${t.status} in ('REQUESTED', 'REFUND_PENDING', 'REFUNDED', 'VOIDED')`),
    check('order_cancellation_amounts_check', sql`${t.daysBefore} >= 0 and ${t.deductionBp} between 0 and 10000 and ${t.deductionAmount} >= 0 and ${t.refundAmount} >= 0`),
    check('order_cancellation_refund_attempts_check', sql`${t.refundAttempts} >= 0`),
    // 같은 취소 ID의 환급 시도 번호는 0~3 [가정]이다(0030, BAT-425, ADR-0316)
    check('order_cancellation_refund_attempt_check', sql`${t.refundAttempt} >= 0 and ${t.refundAttempt} <= 3`),
    // 차액 대상 표시 시각과 그 요청 ID는 함께 있거나 함께 없다(0025)
    check('order_cancellation_deduction_gap_check', sql`(${t.deductionGapAt} is null) = (${t.deductionGapRequestId} is null)`),
    // 다시 열기 목록(열지 않은 이상 표시·차액 건)만 받치는 부분 색인(0025)
    index('order_cancellation_entry_flag_open_idx')
      .on(t.entryRecordedAt)
      .where(sql`${t.entryRecordedAt} is not null and ${t.entryFlagOpenedAt} is null`),
    index('order_cancellation_deduction_gap_open_idx')
      .on(t.deductionGapAt)
      .where(sql`${t.deductionGapAt} is not null and ${t.deductionGapOpenedAt} is null`),
    // 환급 실패 건 다시 열기 목록(열지 않은 건, 회차 취소 요청 ID가 없는 행만)을 받치는 부분 색인(0026)
    index('order_cancellation_refund_failed_open_idx')
      .on(t.refundFailedAt)
      .where(sql`${t.refundFailedAt} is not null and ${t.refundFailedOpenedAt} is null and ${t.eventCancellationRequestId} is null`),
    // '환불 대기' 건을 연 시각은 계좌 대기 표시 없이 쓰지 않는다(0029)
    check('order_cancellation_refund_account_case_check', sql`${t.refundAccountCaseOpenedAt} is null or ${t.refundAccountRequiredAt} is not null`),
    // '환불 대기' 건 다시 열기 목록(열지 않은 건)을 받치는 부분 색인(0029)
    index('order_cancellation_refund_account_open_idx')
      .on(t.refundAccountRequiredAt)
      .where(sql`${t.refundAccountRequiredAt} is not null and ${t.refundAccountCaseOpenedAt} is null`),
    // 계좌 입력 요청 첫 발송·재발송 대상(0039, F-07-15). 계좌 대기이고 다음 요청 시각이 된 행만 센다
    index('order_cancellation_account_notice_due_idx')
      .on(t.refundAccountNoticeNextAt)
      .where(sql`${t.status} = 'REFUND_PENDING' and ${t.refundAccountRequiredAt} is not null`),
    // 계좌 다시 받기의 저장한 답은 키와 함께 쓴다(0031, BAT-425 RV-03). 계좌 원문이 아닌 이름표만
    check(
      'order_cancellation_refund_account_answer_check',
      sql`${t.refundAccountAnswer} is null or (${t.refundAccountIdemKey} is not null and ${t.refundAccountAnswer} in ('REFUNDED', 'REFUND_PENDING', 'REFUND_ACCOUNT_REQUIRED', 'REJECTED'))`,
    ),
  ],
);

export const orderItem = pgTable(
  'order_item',
  {
    orderId: uuid('order_id')
      .notNull()
      .references(() => purchaseOrder.id),
    // 주문 안 줄 번호(1부터)
    lineNo: integer('line_no').notNull(),
    seatId: uuid('seat_id').notNull(),
    // 등급 ID(주문 사건 items의 tierId)
    tier: text('tier').notNull(),
    // 구역 ID(주문 사건 items의 sectionId, ADR-0150)
    sectionId: text('section_id').notNull(),
    // 주문 때 가격 스냅샷(원)
    unitPrice: integer('unit_price').notNull(),
    // 발권 뒤 채운다(ticket DB라 외래 키 없음)
    ticketId: uuid('ticket_id'),
  },
  (t) => [
    primaryKey({ name: 'order_item_pkey', columns: [t.orderId, t.lineNo] }),
    // 한 주문에 같은 좌석은 한 줄(createOrder 입력 검사의 마지막 안전망, 리뷰 2026-11-05)
    uniqueIndex('order_item_seat_key').on(t.orderId, t.seatId),
    check('order_item_unit_price_check', sql`${t.unitPrice} >= 0`),
  ],
);

export const orderEvent = pgTable(
  'order_event',
  {
    orderId: uuid('order_id')
      .notNull()
      .references(() => purchaseOrder.id),
    // 주문마다 1부터 빈틈 없이 늘어난다(purchase_order.event_seq와 같은 UPDATE에서 매긴다)
    seq: integer('seq').notNull(),
    // 이전 상태(첫 행 T1은 비움)
    fromStatus: text('from_status'),
    toStatus: text('to_status').notNull(),
    // 전이 번호 T1~T26
    cause: text('cause').notNull(),
    // account:<계정 ID> | admin:<관리 계정 ID> | system:<작업 이름>
    actor: text('actor').notNull(),
    occurredAt: at('occurred_at').notNull(),
  },
  (t) => [
    primaryKey({ name: 'order_event_pkey', columns: [t.orderId, t.seq] }),
    // 이력 번호는 1부터(빈틈 검사 '행 수 = 마지막 번호'가 0·음수 번호로 속지 않게)
    check('order_event_seq_check', sql`${t.seq} >= 1`),
    // 널(첫 행)은 CHECK를 지난다
    check('order_event_from_status_check', sql`${t.fromStatus} in (${STATUS_LIST})`),
    check('order_event_to_status_check', sql`${t.toStatus} in (${STATUS_LIST})`),
  ],
);

/** 주문 생성·결제 시도 시작·결제 접수·예매 취소·지연 환급 계좌 다시 받기·배상 계좌 입력의 멱등 기록(계정 × 작업 범위, 기술 검토 중간-046) */
export const orderIdempotency = idempotencyRecordTable(
  // BAT-425 RV-03: 지연 환급 계좌 다시 받기·배상 계좌 입력도 같은 표를 쓴다(0031에서 CHECK 확장)
  ['CREATE_ORDER', 'START_PAYMENT', 'ACCEPT_PAYMENT', 'CANCEL_TICKET', 'REFUND_ACCOUNT', 'COMPENSATION_ACCOUNT'],
  'order_idempotency',
);

export const paymentAttempt = pgTable(
  'payment_attempt',
  {
    id: uuid('id').primaryKey(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => purchaseOrder.id),
    pg: text('pg').notNull(),
    // 토스 orderId 또는 포트원 paymentId
    pgOrderRef: text('pg_order_ref'),
    status: text('status').notNull(),
    createdAt: at('created_at').notNull(),
    // 결제 참조 칸(0005, PRF-162). 결제 접수(READY → ACCEPTED)에서 채우고, Saga가 승인 명령을 접수시키거나 과금 없이 끝나면 지운다(PRF-165).
    // 5년 보관은 payment-svc 결제 원장이다. 로그·사건·응답에 싣지 않는다(data-classification '결제 참조', ADR-0044·0053)
    // 토스·시뮬레이터 paymentKey
    pgPaymentKey: text('pg_payment_key'),
    // 포트원 txId
    pgTxId: text('pg_tx_id'),
    // 포트원 paymentToken
    pgPaymentToken: text('pg_payment_token'),
    // 결제창 인증 완료 시각(= 접수 시각. 인증만 따로 알리는 API가 없다). 승인 기한(인증 + 10분)의 기준
    authenticatedAt: at('authenticated_at'),
    // 결제 접수 시각
    acceptedAt: at('accepted_at'),
  },
  (t) => [
    // 활성(READY·ACCEPTED) 결제 시도는 주문마다 하나
    uniqueIndex('payment_attempt_active_key')
      .on(t.orderId)
      .where(sql`${t.status} in ('READY', 'ACCEPTED')`),
    // 주문의 모든 시도(끝난 것 포함)를 찾고, 주문 행을 지울 때 외래 키 검사가 표를 다 훑지 않게(리뷰 2026-11-05)
    index('payment_attempt_order_id_idx').on(t.orderId),
    check('payment_attempt_pg_check', sql`${t.pg} in ('TOSS', 'PORTONE', 'SIMULATOR')`),
    check('payment_attempt_status_check', sql`${t.status} in ('READY', 'ACCEPTED', 'SUPERSEDED', 'EXPIRED')`),
  ],
);

/**
 * 주문 Saga 작업 표(0005, BUILD_ORDER PRF-162, data.md §4 여섯 번째 마이그레이션. ticket_issue_job과 같은 꼴).
 * 결제 접수가 같은 트랜잭션에서 한 행을 넣고(step 'RESERVE'), Saga 실행기(PRF-165)가 next_attempt_at이 지난 행을 임대(lease_until)로 잡아 돈다.
 * 주문 ID가 기본 키라 한 주문에 작업 행은 하나뿐이다(두 탭이 겹쳐도 둘이 될 수 없다, data.md §5 '결제 접수').
 * step 값은 RESERVE(묶기·판 번호 대조·판매 예약)·CONFIRM(승인 명령)·RELEASE(실패 기록 뒤 좌석 Redis 실패 해제) 셋(CHECK, 0006, PRF-165)과
 * AWAIT(승인 명령이 접수돼 결과를 기다림. 결제 결과 당기기가 찾는다, 0010, PRF-171)이다.
 * confirm_sent_at은 승인 명령을 처음 보내기 바로 전에 적고 커밋한 시각이다(있으면 purchase는 혼자 T11을 하지 않는다, 2026-11-05 리뷰 H1).
 * pull_next_at은 결제 결과 당기기의 다음 점검 시각이다(비었으면 아직 묻지 않았다. 당기기가 잡을 때 지금 + 5초 [가정]을 쓴다, 0010, PRF-171)
 */
export const orderSagaJob = pgTable(
  'order_saga_job',
  {
    orderId: uuid('order_id')
      .primaryKey()
      .references(() => purchaseOrder.id),
    // 회차(쓸기·Kafka 키를 회차로 묶는다)
    eventId: uuid('event_id').notNull(),
    // Saga 단계(접수는 'RESERVE'로 넣고, 판매 예약 트랜잭션이 'CONFIRM'으로, 실패 기록 트랜잭션이 'RELEASE'로 바꾼다. PRF-165)
    step: text('step').notNull(),
    // 이 단계를 해 본 횟수
    attempts: integer('attempts').notNull().default(0),
    // 다음에 해 볼 시각(쓸기 색인)
    nextAttemptAt: at('next_attempt_at').notNull(),
    // 잡은 실행기의 임대 끝 시각(잡지 않았으면 비움)
    leaseUntil: at('lease_until'),
    createdAt: at('created_at').notNull(),
    // 승인 명령을 처음 보내기 바로 전에 적은 시각(커밋한 뒤 보낸다). 비었으면 한 번도 보내지 않았다(0006, PRF-165 리뷰 H1)
    confirmSentAt: at('confirm_sent_at'),
    // 결제 결과 당기기의 다음 점검 시각(0010, PRF-171, ADR-0140 결정 1). 비었으면 아직 묻지 않았다. 당기기가 잡을 때 지금 + 5초 [가정],
    // 답이 UNKNOWN이면 30초, 입금 대기·취소 상태·모양 틀림이면 60초, 보류·기록 없음이면 10분 [가정]을 쓴다(domain/payment-pull.ts). Saga 실행기는 이 칸을 읽거나 쓰지 않는다
    pullNextAt: at('pull_next_at'),
  },
  (t) => [
    index('order_saga_job_next_attempt_idx').on(t.nextAttemptAt),
    // 단계 값 넷(RESERVE·CONFIRM·RELEASE는 0006, AWAIT는 0010). 도메인 SAGA_STEPS와 같은 값·차례
    check('order_saga_job_step_check', sql`${t.step} in ('RESERVE', 'CONFIRM', 'RELEASE', 'AWAIT')`),
  ],
);

/**
 * 발권 재시도 큐(0007, BUILD_ORDER PRF-163, data.md §2 ERD ticket_issue_job·§4 여덟 번째 마이그레이션, ADR-0106).
 * 결제 승인을 반영하는 트랜잭션(판매 행 SOLD, 주문 APPROVED)이 한 행을 넣고, 발권(CONFIRMED)·보상(COMPENSATED)과 같은 트랜잭션에서 지운다.
 * 발권 호출·다시 하기는 PRF-170이다. 주문 ID가 기본 키라 한 주문에 행은 하나뿐이다(order_saga_job과 같은 꼴).
 * 발권 실행기(PRF-170)는 order_saga_job과 같이 짧은 트랜잭션에서 FOR UPDATE SKIP LOCKED로 골라 임대(lease_until)를 쓰고 커밋한 뒤, 잠금 밖에서 ticket-svc를 부른다(0009).
 */
export const ticketIssueJob = pgTable(
  'ticket_issue_job',
  {
    orderId: uuid('order_id')
      .primaryKey()
      .references(() => purchaseOrder.id),
    // 회차(쓸기·Kafka 키를 회차로 묶는다)
    eventId: uuid('event_id').notNull(),
    // 발권 시도 수
    attempts: integer('attempts').notNull().default(0),
    // 다음 시도 시각(1초에서 두 배씩 최대 60초 간격 [가정]). 다시 보내도 결과가 같은 오류면 비워 자동 재시도를 멈춘다(그래서 널 허용)
    nextAttemptAt: at('next_attempt_at'),
    // 발권 기한 = 결제 승인 + 30분 [가정]. 넘기면 SEV1과 CS 처리함 TICKET_NOT_ISSUED
    issueDueAt: at('issue_due_at').notNull(),
    // 마지막 gRPC 상태 코드
    lastError: text('last_error'),
    // 60초 [가정] 넘게 남으면 SEV2와 trade.orders ISSUE_DELAYED
    createdAt: at('created_at').notNull(),
    // 잡은 발권 실행기의 임대 끝 시각(잡지 않았으면 비움). 잡기는 30초 [가정]를 쓰고, 성공·다시 보내기·멈추기가 비운다(0009, PRF-170)
    leaseUntil: at('lease_until'),
    // trade.orders ISSUE_DELAYED를 낸 시각. 비었으면 아직 내지 않았다(주문마다 한 번, 0009, PRF-170)
    delayedAt: at('delayed_at'),
    // 발권 기한(issue_due_at) 넘김 신호(SEV1 오류 로그·지표)를 낸 시각. 비었으면 아직 내지 않았다(주문마다 한 번, 0009, PRF-170)
    overdueAt: at('overdue_at'),
    // 이 발권을 낳은 승인 사건의 순번(재발권이 앞 세대와 멱등 충돌하지 않게, BUILD_ORDER HOT-152, 0013). 0은 세대를 적지 않은 행이다
    issueGeneration: bigint('issue_generation', { mode: 'number' }).notNull().default(0),
    /**
     * TICKET_NOT_ISSUED CS 건을 열 후보로 정한 시각(F-06-3 T1, ADR-0106). 기한 넘김(markOverdue)이나 자동 재시도 멈춤(stop)이 한 번 적는다.
     * not_issued_case_opened_at이 빌 때 실행기 틱 끝이 ops-svc에 건을 열고, 2xx를 받은 뒤에만 연 시각을 적는다(0044)
     */
    notIssuedCaseAt: at('not_issued_case_at'),
    /** 후보로 정한 신호(DEADLINE_EXCEEDED·AUTO_RETRY_STOPPED). 건의 category가 된다. 첫 신호를 덮지 않는다 */
    notIssuedCaseReason: text('not_issued_case_reason'),
    /** 그 건을 ops-svc가 2xx로 받은 시각. not_issued_case_at이 있는데 비어 있으면 다시 연다. not_issued_case_at 없이 쓰지 않는다(CHECK) */
    notIssuedCaseOpenedAt: at('not_issued_case_opened_at'),
  },
  (t) => [
    index('ticket_issue_job_next_attempt_idx').on(t.nextAttemptAt),
    // TICKET_NOT_ISSUED 건 다시 열기 목록(열지 않은 후보)을 받치는 부분 색인(0044, F-06-3 T1)
    index('ticket_issue_job_not_issued_case_open_idx')
      .on(t.notIssuedCaseAt)
      .where(sql`${t.notIssuedCaseAt} is not null and ${t.notIssuedCaseOpenedAt} is null`),
    check('ticket_issue_job_not_issued_case_check', sql`${t.notIssuedCaseReason} in ('DEADLINE_EXCEEDED', 'AUTO_RETRY_STOPPED')`),
    check('ticket_issue_job_not_issued_case_opened_check', sql`${t.notIssuedCaseOpenedAt} is null or ${t.notIssuedCaseAt} is not null`),
  ],
);

/**
 * 닫힌 주문 과금(CHARGED_ON_CLOSED_ORDER) CS 건 후보(0046, PRF-175, ADR-0400). 결제 결과 반영이 그 까닭으로 보류할 때 주문마다 한 번 넣고,
 * 발권 실행기 틱 끝이 ops-svc에 건을 연 뒤 2xx를 받은 시각을 적는다. 좌석·계정·금액은 두지 않는다(대상은 주문 ID뿐)
 */
export const chargedClosedOrderCase = pgTable(
  'charged_closed_order_case',
  {
    orderId: uuid('order_id')
      .primaryKey()
      .references(() => purchaseOrder.id),
    /** 과금 사건 종류(APPROVED·AWAITING_DEPOSIT). 건의 category가 된다. 첫 사건을 덮지 않는다 */
    eventType: text('event_type').notNull(),
    /** 보류하며 후보로 정한 시각 */
    detectedAt: at('detected_at').notNull(),
    /** ops-svc가 2xx로 받은 시각. 비었으면 다음 틱에 다시 연다 */
    caseOpenedAt: at('case_opened_at'),
  },
  (t) => [
    check('charged_closed_order_case_event_type_check', sql`${t.eventType} in ('APPROVED', 'AWAITING_DEPOSIT')`),
    // 열지 않은 후보 목록을 받치는 부분 색인
    index('charged_closed_order_case_open_idx').on(t.detectedAt).where(sql`${t.caseOpenedAt} is null`),
  ],
);

/** 티켓 무효 큐(0013, BUILD_ORDER HOT-152, data.md §2 ERD ticket_void_job). 입금 오류 되돌림(T21) 트랜잭션이 넣고 무효 호출이 끝나면 지운다 */
export const ticketVoidJob = pgTable(
  'ticket_void_job',
  {
    orderId: uuid('order_id')
      .primaryKey()
      .references(() => purchaseOrder.id),
    eventId: uuid('event_id').notNull(),
    // 무효로 할 발권 세대(되돌림 직전의 payment_event_seq)
    issueGeneration: bigint('issue_generation', { mode: 'number' }).notNull(),
    attempts: integer('attempts').notNull().default(0),
    // 다음 시도 시각. 다시 보내도 결과가 같은 오류면 비워 자동 재시도를 멈춘다(그래서 널 허용)
    nextAttemptAt: at('next_attempt_at'),
    leaseUntil: at('lease_until'),
    lastError: text('last_error'),
    createdAt: at('created_at').notNull(),
  },
  (t) => [index('ticket_void_job_next_attempt_idx').on(t.nextAttemptAt)],
);

/**
 * 보상 세 걸음의 상태 표(0032, BAT-011, PRF-173, ADR-0354 결정 3, data.md §2 order_compensation).
 * 회차 취소 확정 뒤(사유 EVENT_CANCELLED)와 CS가 확인한 발권 전 주문의 시스템 잘못 환불(사유 EXCEPTION, ADR-0423 결정 7)에서 발권 대기(APPROVED) 주문마다 한 행이고, STARTED·FENCED가 보상 중이다.
 * 결제 취소가 끝나면 같은 트랜잭션에서 주문 T20(APPROVED → COMPENSATED)과 status COMPENSATED를 쓴다. status 값·차례는 도메인 COMPENSATION_STATUSES와 같다
 */
export const orderCompensation = pgTable(
  'order_compensation',
  {
    orderId: uuid('order_id')
      .primaryKey()
      .references(() => purchaseOrder.id),
    status: text('status').notNull(),
    // 막는 사유(order_cancellation.reason과 같은 글, 회차 취소는 EVENT_CANCELLED). ticket-svc BlockTicketIssuance에 그대로 싣는다
    reason: text('reason').notNull(),
    // 그 주문의 마지막 APPROVED 결제 ID(payment-svc 결제 원장). 알게 되면 채운다
    paymentId: text('payment_id'),
    startedAt: at('started_at').notNull(),
    fencedAt: at('fenced_at'),
    /** 보상 완료(결제 취소·T20) 시각 */
    canceledAt: at('canceled_at'),
    attempts: integer('attempts').notNull().default(0),
    // 다음 시도 시각. 다시 보내지 않으면(끝남) 비운다
    nextAttemptAt: at('next_attempt_at'),
    // 실행기가 잡은 동안의 임대 끝(30초 [가정])
    leaseUntil: at('lease_until'),
    lastError: text('last_error'),
    updatedAt: at('updated_at').notNull(),
    // 보상 실패 CS 건('환급 실패' REFUND_FAILED·category COMPENSATION)을 ops-svc가 2xx로 받은 시각(0048, PRF-175-FIX D14, ADR-0423 결정 9). 비면 아직 열지 않았다
    failureCaseOpenedAt: at('failure_case_opened_at'),
    /** 좌석을 다시 판매로 돌린 시각(0065, ADR-0675). 회차 취소의 보상은 늘 비어 있다 */
    seatsReturnedAt: at('seats_returned_at'),
  },
  (t) => [
    // 다시 보낼 행(STARTED·FENCED)만 담는 부분 색인(§5.1). 끝난 행은 색인에 없다
    index('order_compensation_next_attempt_idx')
      .on(t.nextAttemptAt)
      .where(sql`${t.status} in ('STARTED', 'FENCED')`),
    // 건을 열 후보(FAILED이면서 열지 않은 행)만 담는 부분 색인(0048). FAILED 시각(updated_at)·주문 ID 차례로 고른다
    index('order_compensation_failure_case_idx')
      .on(t.updatedAt, t.orderId)
      .where(sql`${t.status} = 'FAILED' and ${t.failureCaseOpenedAt} is null`),
    index('order_compensation_seat_return_idx')
      .on(t.canceledAt, t.orderId)
      .where(sql`${t.status} = 'COMPENSATED' and ${t.reason} <> 'EVENT_CANCELLED' and ${t.seatsReturnedAt} is null`),
    check('order_compensation_status_check', sql`${t.status} in ('STARTED', 'FENCED', 'COMPENSATED', 'FAILED')`),
    check('order_compensation_attempts_check', sql`${t.attempts} >= 0`),
    check('order_compensation_reason_check', sql`length(${t.reason}) > 0`),
  ],
);

/**
 * 계정 병합 대응표(docs/data.md §4 경계 9, asyncapi identity.accounts-merged, F-07-2 IR-02).
 * identity-svc가 계정을 병합해도 주문·원장의 account_id는 고치지 않는다. purchase-svc는 이 표만 채우고,
 * '내 주문' 조회·소유 확인을 account_id = ANY(대표 계정 + 흡수 계정 ID들)로 넓힌다.
 * absorbed_account_id가 PK라 같은 병합 사건을 다시 받아도 한 행이다(멱등). merge_id는 처리한 사건을 남기는 칸이다.
 */
export const mergedAccount = pgTable(
  'merged_account',
  {
    absorbedAccountId: uuid('absorbed_account_id').primaryKey(),
    representativeAccountId: uuid('representative_account_id').notNull(),
    mergeId: uuid('merge_id').notNull(),
    mergedAt: at('merged_at').notNull(),
  },
  (t) => [index('merged_account_representative_idx').on(t.representativeAccountId)],
);
