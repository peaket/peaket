// ticket DB 스키마(BUILD_ORDER HOT-160, docs/data.md §2 `ticket`·`ticket_cancellation`, docs/features/payment.md §2·§4.1).
// 마이그레이션은 migrations/0000_ticket.sql이다. 다른 논리 DB의 주문·좌석 ID에는 외래키를 걸지 않는다.
import { sql } from 'drizzle-orm';
import { bigint, boolean, check, customType, index, integer, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

const at = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });

/** 발권 세대 단위 멱등 기록. 같은 (order_id, issue_generation)은 한 번만 발권한다. */
export const ticketIssue = pgTable(
  'ticket_issue',
  {
    orderId: uuid('order_id').notNull(),
    issueGeneration: bigint('issue_generation', { mode: 'number' }).notNull(),
    eventId: uuid('event_id').notNull(),
    /** 결제자. 매표소에서 판 종이 표의 발권이면 비운다(0045, ADR-0648) */
    payerAccountId: uuid('payer_account_id'),
    /** 발권 내용(좌석·회차·결제자·세대)의 SHA-256. 같은 세대에 다른 내용이면 거절한다. */
    fingerprint: text('fingerprint').notNull(),
    createdAt: at('created_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.orderId, t.issueGeneration] })],
);

/**
 * 주문 단위 발권 막기(BAT-011, HOT-161·PRF-173, 0011, docs/data.md ticket_issue_guard).
 * IssueTickets와 BlockTicketIssuance가 이 행을 먼저 잠가 같은 주문의 발권과 막기를 한 차례로 가른다.
 * blocked_at이 비어 있으면 아직 막지 않은 잠금 자리이고(발권이 먼저 만든다), 값이 있으면 막힌 주문이다
 */
export const ticketIssueGuard = pgTable('ticket_issue_guard', {
  orderId: uuid('order_id').primaryKey(),
  blockedAt: at('blocked_at'),
  /** 막은 사유(감사·로그용). 없을 수 있다 */
  reason: text('reason'),
});

/** 티켓. docs/data.md `ticket`의 최소 칸만 둔다. 상태는 계약의 일곱 값만 CHECK로 막는다. */
export const ticket = pgTable(
  'ticket',
  {
    id: uuid('id').primaryKey(),
    /** 보유자. 처음에는 결제자다. 종이 표만 비운다 */
    accountId: uuid('account_id'),
    payerAccountId: uuid('payer_account_id'),
    /** 매표소에서 판 종이 표인가(0045, ADR-0648). 참이면 두 계정이 모두 비고, 거짓이면 모두 있다 */
    paper: boolean('paper').notNull().default(false),
    /** 유보석에서 0원으로 발행한 초대권인가(0052, ADR-0712). 종이 표만 참일 수 있다 */
    invitation: boolean('invitation').notNull().default(false),
    orderId: uuid('order_id').notNull(),
    eventId: uuid('event_id').notNull(),
    seatId: uuid('seat_id').notNull(),
    /** 발권 때 좌석맵 판에서 읽은 사람이 읽는 이름. 없으면 읽을 때 seat_id로 물러난다(F-05-12 O-T2 ②) */
    seatLabel: text('seat_label'),
    /** 주문의 예매번호(purchase_order.booking_no, 발권 때 복사). 옛 표와 종이 표는 빈다(0047) */
    bookingNo: text('booking_no'),
    /** 좌석 배치의 게이트 구역. 지금은 발권 때 빈 값으로 두고, 좌석 배치 연결이 붙으면 채운다. */
    gateZone: text('gate_zone').notNull().default(''),
    status: text('status').notNull(),
    issueGeneration: bigint('issue_generation', { mode: 'number' }).notNull(),
    /** 스캐너가 읽는 공개 포인터(PEAKET1:<ticket_id>) */
    qrPayload: text('qr_payload').notNull(),
    /** 티켓 키 SHA-256(hex). 원문은 발권 응답에만 있다. */
    keyHash: text('key_hash').notNull(),
    keyRevokedAt: at('key_revoked_at'),
    /** 양도 요청이 진행 중이면 참. 팬 취소가 이 값을 보고 거절한다. */
    transferPending: boolean('transfer_pending').notNull().default(false),
    /** 부정 예매 양도 잠금 사건 ID(ADR-0171). 잠금 판은 fraud_lock_version에 둔다. */
    fraudLockCaseId: uuid('fraud_lock_case_id'),
    /** 그 사건이 이 표에 적은 판(ADR-0171, 0010). 같은 사건의 더 큰 판만 반영한다 */
    fraudLockVersion: bigint('fraud_lock_version', { mode: 'number' }).notNull().default(0),
    version: integer('version').notNull().default(0),
    /** 온라인 표를 종이로 바꿨으면 지금 유효한 종이의 발권 시각(0054, ADR-0708) */
    paperIssuedAt: at('paper_issued_at'),
    paperPrintedAt: at('paper_printed_at'),
    /** 발권 때 받은 공연 시작. 판정은 연기까지 반영하는 event_entry_time을 먼저 본다(ADR-0543) */
    eventStartsAt: at('event_starts_at'),
    createdAt: at('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('ticket_order_generation_seat_key').on(t.orderId, t.issueGeneration, t.seatId),
    index('ticket_wallet_idx').on(t.accountId, t.createdAt, t.id),
    index('ticket_order_idx').on(t.orderId, t.issueGeneration),
    /** 입장 기록 마감 후보의 exists 확인과 F-05-4 스캐너 패키지 질의(마이그레이션 0020, F-05-6 IR-03) */
    index('ticket_event_idx').on(t.eventId),
    /** 결제자 찾기: 계정 병합 확인(첫 칸만)과 후기 자격(결제자, 회차)이 함께 쓴다(마이그레이션 0025, 동시 생성, F-05-11-merge IR-02) */
    index('ticket_payer_account_idx').on(t.payerAccountId, t.eventId),
    check('ticket_status_check', sql`${t.status} IN ('ISSUED', 'ACTIVE', 'TRANSFER_PENDING', 'CANCEL_REQUESTED', 'REFUNDED', 'FLAGGED', 'VOIDED')`),
    check(
      'ticket_paper_account_check',
      sql`(${t.paper} AND ${t.accountId} IS NULL AND ${t.payerAccountId} IS NULL) OR (NOT ${t.paper} AND ${t.accountId} IS NOT NULL AND ${t.payerAccountId} IS NOT NULL)`,
    ),
    check('ticket_invitation_check', sql`NOT ${t.invitation} OR ${t.paper}`),
    check('ticket_paper_exchange_check', sql`(${t.paperIssuedAt} IS NULL OR NOT ${t.paper}) AND (${t.paperPrintedAt} IS NULL OR ${t.paperIssuedAt} IS NOT NULL)`),
  ],
);

export type TicketRow = typeof ticket.$inferSelect;
/** 온라인에서 산 표의 행. 양도·재발급·돌려주기처럼 계정으로 하는 일은 이 행만 다룬다 */
export type AccountTicketRow = TicketRow & { readonly accountId: string; readonly payerAccountId: string };
/** 계정이 있는 표인가. 종이 표는 계정으로 찾는 길에서 '없는 표'다 */
export const hasAccount = (r: TicketRow): r is AccountTicketRow => r.accountId !== null && r.payerAccountId !== null;

/** 온라인 표를 종이로 바꾸고 뽑은 기록(0054, ADR-0708). 누가 언제 어느 기기에서 했는지 더하기만 하고, 표를 지우면 함께 지워진다(0071) */
export const paperExchangeLog = pgTable(
  'paper_exchange_log',
  {
    id: uuid('id').primaryKey(),
    ticketId: uuid('ticket_id')
      .notNull()
      .references(() => ticket.id, { onDelete: 'cascade' }),
    eventId: uuid('event_id').notNull(),
    action: text('action').$type<'EXCHANGED' | 'REISSUED' | 'PRINTED'>().notNull(),
    /** REISSUED만 채운다 */
    reason: text('reason'),
    /** 회차가 끝나고 1년 뒤 정비가 비운다(0073) */
    staffAccountId: uuid('staff_account_id'),
    scannerDeviceId: uuid('scanner_device_id').notNull(),
    createdAt: at('created_at').notNull(),
  },
  (t) => [
    index('paper_exchange_log_ticket_idx').on(t.ticketId, t.createdAt),
    index('paper_exchange_log_event_idx').on(t.eventId, t.createdAt),
    check('paper_exchange_log_action_check', sql`${t.action} IN ('EXCHANGED', 'REISSUED', 'PRINTED')`),
    check('paper_exchange_log_reason_check', sql`(${t.action} = 'REISSUED') = (${t.reason} IS NOT NULL) AND (${t.reason} IS NULL OR ${t.reason} IN ('LOST', 'DAMAGED', 'PRINT_FAILED'))`),
  ],
);

/** 회차의 공연 시작과 입장 시작(0031, ADR-0543). 발권이 줄을 만들고 배경 작업이 core-svc 값으로 채운다 */
export const eventEntryTime = pgTable('event_entry_time', {
  eventId: uuid('event_id').primaryKey(),
  startsAt: at('starts_at'),
  entryOpensAt: at('entry_opens_at'),
  /** 연기로 starts_at을 옮긴 때. 있으면 core 사본의 옛 시작으로 덮지 않는다 */
  postponedAt: at('postponed_at'),
  checkedAt: at('checked_at'),
});

/** 양도 요청(0010, BUILD_ORDER GAT-050, docs/data.md `transfer_offer`). id = 요청의 Idempotency-Key */
export const transferOffer = pgTable(
  'transfer_offer',
  {
    id: uuid('id').primaryKey(),
    ticketId: uuid('ticket_id')
      .notNull()
      .references(() => ticket.id),
    fromAccountId: uuid('from_account_id').notNull(),
    toAccountId: uuid('to_account_id').notNull(),
    status: text('status').notNull(),
    withdrawReason: text('withdraw_reason'),
    expiresAt: at('expires_at').notNull(),
    decidedAt: at('decided_at'),
    createdAt: at('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('transfer_offer_open_key').on(t.ticketId).where(sql`${t.status} = 'OFFERED'`),
    index('transfer_offer_expires_idx').on(t.expiresAt).where(sql`${t.status} = 'OFFERED'`),
    index('transfer_offer_recipient_idx').on(t.toAccountId, t.status),
    index('transfer_offer_ticket_idx').on(t.ticketId, t.status),
    check('transfer_offer_status_check', sql`${t.status} IN ('OFFERED', 'ACCEPTED', 'REJECTED', 'WITHDRAWN', 'EXPIRED', 'RECLAIMED')`),
    check(
      'transfer_offer_withdraw_reason_check',
      sql`${t.withdrawReason} IS NULL OR ${t.withdrawReason} IN ('SENDER', 'ACCOUNT_DELETED', 'DEPOSIT_ERROR', 'EVENT_CANCELLED', 'EVENT_POSTPONED', 'FRAUD_LOCK')`,
    ),
  ],
);

/**
 * 받는 사람 조회 기록(0018, F-05-2, ASVS 2.4.1). 시도마다 한 행, 회원 코드·휴대폰 번호 원문·찾은 계정 ID는 남기지 않는다.
 * result는 FOUND·NOT_FOUND·LIMITED·UNAVAILABLE이고 LIMITED는 한도 셈에서 뺀다(창 안 마지막 60분의 나머지 결과를 센다)
 */
export const transferRecipientLookup = pgTable(
  'transfer_recipient_lookup',
  {
    id: uuid('id').primaryKey(),
    accountId: uuid('account_id').notNull(),
    lookedUpAt: at('looked_up_at').notNull(),
    result: text('result').notNull(),
  },
  (t) => [
    index('transfer_recipient_lookup_account_idx').on(t.accountId, t.lookedUpAt),
    check('transfer_recipient_lookup_result_check', sql`${t.result} IN ('FOUND', 'NOT_FOUND', 'LIMITED', 'UNAVAILABLE')`),
  ],
);

/** 돌려주기 멱등 기록(0018, F-05-2, guidelines §4). (account_id, idempotency_key)로 한 번만 처리하고 같은 표면 처음 200을 재생한다 */
export const ticketReturn = pgTable(
  'ticket_return',
  {
    idempotencyKey: uuid('idempotency_key').notNull(),
    accountId: uuid('account_id').notNull(),
    ticketId: uuid('ticket_id')
      .notNull()
      .references(() => ticket.id),
    returnedAt: at('returned_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.accountId, t.idempotencyKey] })],
);

/** 계정 단위 부정 예매 양도 잠금(0010, docs/data.md `fraud_transfer_lock`, ADR-0171·0173) */
export const fraudTransferLock = pgTable(
  'fraud_transfer_lock',
  {
    caseId: uuid('case_id').notNull(),
    eventId: uuid('event_id').notNull(),
    accountId: uuid('account_id').notNull(),
    locked: boolean('locked').notNull(),
    version: bigint('version', { mode: 'number' }).notNull(),
    expiresAt: at('expires_at').notNull(),
    changedAt: at('changed_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.caseId, t.eventId, t.accountId] })],
);

/** 입장용 기기 공개키(offline-gate §2·§3, ADR-0025·0051). 티켓당 유효 키 하나, 폐기 키는 목록에 남긴다. */
export const deviceKey = pgTable(
  'device_key',
  {
    id: uuid('id').primaryKey(),
    ticketId: uuid('ticket_id').notNull(),
    /** QR v1 keyId 8바이트 */
    keyId: bytea('key_id').notNull(),
    /** 압축 P-256 공개키 33바이트 */
    publicKey: bytea('public_key').notNull(),
    /** 키를 등록한 계정(F-05-2 0018. 양도 뒤 보유자와 다를 수 있어 등록 시점 값을 남긴다) */
    accountId: uuid('account_id'),
    reason: text('reason').notNull(),
    registeredAt: at('registered_at').notNull(),
    revokedAt: at('revoked_at'),
  },
  (t) => [
    uniqueIndex('device_key_active_key').on(t.ticketId).where(sql`${t.revokedAt} IS NULL`),
    index('device_key_ticket_key_idx').on(t.ticketId, t.keyId),
    check('device_key_reason_check', sql`${t.reason} IN ('ISSUE', 'REISSUE', 'TRANSFER', 'BOOTH')`),
    check('device_key_key_id_len', sql`octet_length(${t.keyId}) = 8`),
    check('device_key_public_key_len', sql`octet_length(${t.publicKey}) = 33`),
  ],
);

/**
 * 계정 입장 기기(마이그레이션 0027, docs/features/offline-gate.md §2 '계정 입장 기기').
 * 활성 입장 기기 1대(부분 유니크)와 예비 기기를 합쳐 계정당 최대 3대. 키는 브라우저가 만들고 공개키만 둔다.
 * 이 기기의 키가 티켓별 유효 키(device_key)로 내려가며, 활성 기기를 바꾸면 입장 전 티켓 바인딩을 같은 트랜잭션에서 교체한다.
 */
export const accountAdmissionDevice = pgTable(
  'account_admission_device',
  {
    deviceId: uuid('device_id').primaryKey(),
    accountId: uuid('account_id').notNull(),
    /** 브라우저 프로필이 보관하는 영구 식별자. 키가 새로 만들어져도 같은 기기 행을 찾는다(0028) */
    clientDeviceId: text('client_device_id'),
    keyId: bytea('key_id').notNull(),
    publicKey: bytea('public_key').notNull(),
    name: text('name').notNull(),
    platform: text('platform').notNull(),
    active: boolean('active').notNull().default(false),
    createdAt: at('created_at').notNull(),
    lastUsedAt: at('last_used_at').notNull(),
    revokedAt: at('revoked_at'),
  },
  (t) => [
    uniqueIndex('account_admission_device_active_uq').on(t.accountId).where(sql`${t.active} AND ${t.revokedAt} IS NULL`),
    uniqueIndex('account_admission_device_key_uq').on(t.accountId, t.keyId).where(sql`${t.revokedAt} IS NULL`),
    uniqueIndex('account_admission_device_client_uq').on(t.accountId, t.clientDeviceId).where(sql`${t.revokedAt} IS NULL AND ${t.clientDeviceId} IS NOT NULL`),
    index('account_admission_device_account_idx').on(t.accountId, t.revokedAt),
    check('account_admission_device_platform_check', sql`${t.platform} IN ('mobile', 'tablet', 'desktop')`),
    check('account_admission_device_client_id_len', sql`${t.clientDeviceId} IS NULL OR char_length(${t.clientDeviceId}) BETWEEN 16 AND 64`),
    check('account_admission_device_key_id_len', sql`octet_length(${t.keyId}) = 8`),
    check('account_admission_device_public_key_len', sql`octet_length(${t.publicKey}) = 33`),
    check('account_admission_device_name_len', sql`char_length(${t.name}) BETWEEN 1 AND 60`),
  ],
);

/**
 * 입장 키 알림 보낼 표(docs/data.md device_key_notice, ADR-0363 결정 4, 마이그레이션 0012). 성공한 교체·입장 시작 뒤 첫 등록이
 * 등록과 같은 트랜잭션에 한 행을 적고, 보내기 반복이 core-svc 알림 내부 입구로 보낸다. 연락처·키 값은 두지 않는다
 */
export const deviceKeyNotice = pgTable(
  'device_key_notice',
  {
    /** core-svc 알림 중복 키에 들어간다 */
    id: uuid('id').primaryKey(),
    /** 새로 등록한 키 */
    deviceKeyId: uuid('device_key_id')
      .notNull()
      .references(() => deviceKey.id),
    ticketId: uuid('ticket_id')
      .notNull()
      .references(() => ticket.id),
    /** 알림 받을 계정(그때의 보유자) */
    accountId: uuid('account_id').notNull(),
    type: text('type').notNull(),
    createdAt: at('created_at').notNull(),
    attempts: integer('attempts').notNull().default(0),
    nextAttemptAt: at('next_attempt_at').notNull(),
    sentAt: at('sent_at'),
  },
  (t) => [
    uniqueIndex('device_key_notice_device_key_uq').on(t.deviceKeyId),
    index('device_key_notice_due_idx').on(t.nextAttemptAt).where(sql`${t.sentAt} IS NULL`),
    check('device_key_notice_type_check', sql`${t.type} IN ('DEVICE_KEY_REISSUED', 'DEVICE_KEY_LATE_ISSUE')`),
    check('device_key_notice_attempts_check', sql`${t.attempts} >= 0`),
  ],
);

/** 취소표. (cancellation_id, ticket_id)로 멱등하다. */
export const ticketCancellation = pgTable(
  'ticket_cancellation',
  {
    cancellationId: uuid('cancellation_id').notNull(),
    ticketId: uuid('ticket_id').notNull(),
    orderId: uuid('order_id').notNull(),
    result: text('result').notNull(),
    /** CancelTickets 요청의 취소 사유(0009, 다시 보기 R1). USER인 기록만 첫 팬 취소로 싣는다. 널 허용 */
    reason: text('reason'),
    cancelledAt: at('cancelled_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.cancellationId, t.ticketId] }),
    index('ticket_cancellation_ticket_idx').on(t.ticketId),
    check('ticket_cancellation_reason_check', sql`${t.reason} IS NULL OR ${t.reason} IN ('USER', 'EVENT_CANCELLED', 'EVENT_POSTPONED', 'ACCOUNT_WITHDRAWAL', 'EXCEPTION', 'MINOR_CONTRACT_CANCEL', 'FRAUD')`),
  ],
);

/** 양도 회수 결과(F-06-3, transfer-refund §3.1·§7.2, docs/data.md transfer_reclaim). (approval_id, ticket_id)로 멱등하고 건너뜀도 남긴다 */
export const transferReclaim = pgTable(
  'transfer_reclaim',
  {
    approvalId: uuid('approval_id').notNull(),
    ticketId: uuid('ticket_id')
      .notNull()
      .references(() => ticket.id),
    expectedPayerAccountId: uuid('expected_payer_account_id').notNull(),
    expectedHolderAccountId: uuid('expected_holder_account_id').notNull(),
    previousHolderAccountId: uuid('previous_holder_account_id'),
    result: text('result').notNull(),
    createdAt: at('created_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.approvalId, t.ticketId] }),
    uniqueIndex('transfer_reclaim_approval_uq').on(t.approvalId),
    check('transfer_reclaim_result_check', sql`${t.result} in ('RECLAIMED', 'SKIPPED_ENTRY_STARTED', 'SKIPPED_ENTRY_RECORDED', 'SKIPPED_NOT_TRANSFERRED', 'SKIPPED_HOLDER_CHANGED')`),
  ],
);

/** 부정 예매 운영자 취소의 표별 결과(0008, BUILD_ORDER GAT-080, docs/data.md ticket_operator_cancellation). (approval_id, ticket_id)로 멱등하다. 건너뜀도 남긴다 */
export const ticketOperatorCancellation = pgTable(
  'ticket_operator_cancellation',
  {
    approvalId: uuid('approval_id').notNull(),
    ticketId: uuid('ticket_id')
      .notNull()
      .references(() => ticket.id),
    orderId: uuid('order_id').notNull(),
    fraudCaseId: uuid('fraud_case_id').notNull(),
    result: text('result').notNull(),
    /** 거둔 양도 요청 ID. 거둘 진행 중 요청이 없었으면 비운다 */
    withdrawnTransferOfferId: text('withdrawn_transfer_offer_id'),
    cancelledAt: at('cancelled_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.approvalId, t.ticketId] }),
    check('ticket_operator_cancellation_result_check', sql`${t.result} IN ('CANCELED', 'SKIPPED_ALREADY_ENDED', 'SKIPPED_ENTRY_RECORDED', 'SKIPPED_HOLDER_CHANGED')`),
  ],
);

/**
 * 양도 알림 보낼 표(docs/data.md `transfer_notice`, docs/features/notify.md §4.13, 마이그레이션 0023).
 * 양도 사건과 같은 트랜잭션에 두 사람(약한 재인증은 한 사람) 행을 적고, 보내기 반복이 core-svc 내부 입구로 보낸다.
 * 중복 키 (type, offer_id, account_id)가 같은 사건의 재전송을 한 행으로 막는다. 연락처·금액은 두지 않는다
 */
export const transferNotice = pgTable(
  'transfer_notice',
  {
    id: uuid('id').primaryKey(),
    type: text('type').notNull(),
    party: text('party').notNull(),
    offerId: uuid('offer_id').notNull(),
    ticketId: uuid('ticket_id').notNull(),
    eventId: uuid('event_id').notNull(),
    accountId: uuid('account_id').notNull(),
    reason: text('reason'),
    createdAt: at('created_at').notNull(),
    attempts: integer('attempts').notNull().default(0),
    nextAttemptAt: at('next_attempt_at').notNull(),
    /** 다른 파드가 같은 행을 겹쳐 잡지 않게 미는 시각. next_attempt_at(재시도)과 섞지 않는다 */
    leaseUntil: at('lease_until'),
    sentAt: at('sent_at'),
  },
  (t) => [
    uniqueIndex('transfer_notice_event_account_uq').on(t.type, t.offerId, t.accountId),
    index('transfer_notice_due_idx').on(t.nextAttemptAt).where(sql`${t.sentAt} IS NULL`),
    index('transfer_notice_sent_idx').on(t.sentAt).where(sql`${t.sentAt} IS NOT NULL`),
    check(
      'transfer_notice_type_check',
      sql`${t.type} IN ('TRANSFER_OFFERED', 'TRANSFER_ACCEPTED', 'TRANSFER_REJECTED', 'TRANSFER_WITHDRAWN', 'TRANSFER_EXPIRED', 'TICKET_RETURNED', 'TRANSFER_WEAK_REAUTH')`,
    ),
    check('transfer_notice_party_check', sql`${t.party} IN ('SENDER', 'RECIPIENT', 'PAYER', 'RETURNER')`),
    check('transfer_notice_reason_check', sql`${t.reason} IS NULL OR ${t.reason} IN ('SENDER', 'EVENT_CANCELLED', 'EVENT_POSTPONED', 'OTHER')`),
    check('transfer_notice_attempts_check', sql`${t.attempts} >= 0`),
  ],
);

/**
 * 탈퇴 참여자 호출 기록(docs/features/identity.md §8, 계획 §5 T5, IR-03·15). deadline_at_ms를 실제로 남기고,
 * 가장 오래된 PENDING의 나이를 `ticket_transfer_withdrawal_pending_seconds`로 낸다.
 */
export const transferWithdrawalRun = pgTable(
  'transfer_withdrawal_run',
  {
    id: uuid('id').primaryKey(),
    accountId: uuid('account_id').notNull(),
    deadlineAt: at('deadline_at'),
    state: text('state').notNull(),
    returnedTickets: integer('returned_tickets').notNull().default(0),
    withdrawnOffers: integer('withdrawn_offers').notNull().default(0),
    rejectedOffers: integer('rejected_offers').notNull().default(0),
    pendingReceivedTickets: integer('pending_received_tickets').notNull().default(0),
    pendingSentOffers: integer('pending_sent_offers').notNull().default(0),
    pendingReceivedOffers: integer('pending_received_offers').notNull().default(0),
    createdAt: at('created_at').notNull(),
  },
  (t) => [
    index('transfer_withdrawal_run_account_idx').on(t.accountId, t.createdAt),
    check('transfer_withdrawal_run_state_check', sql`${t.state} IN ('DONE', 'PENDING')`),
  ],
);
