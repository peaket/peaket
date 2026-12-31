// 양도·돌려주기의 순수 규칙(BUILD_ORDER GAT-050·GAT-055, docs/features/transfer-refund.md §3.1·§4·§4.1).
// 저장소·HTTP와 떼어 시험한다. 시각은 모두 epoch ms이고, 입장 시작은 회차 시각(event_entry_time)에서 읽는다(ADR-0543).
import { createCipheriv, createDecipheriv, createHash } from 'node:crypto';
import { entryStarted, type EventTimes, ownershipFreezeAtMs } from './entry-time.js';
import { type GateFields, gateFieldsOf, ticketLabelsOf, type TicketStatus, type WalletGateFacts } from './ticket.js';

/** 양도 요청 기한(POL-017): 요청 + 48시간과 양도 마감 가운데 이른 때 */
export const TRANSFER_OFFER_TTL_MS = 48 * 60 * 60 * 1000;
/** 양도 마감: 공연 시작 2시간 전과 입장 시작 중 이른 때(POL-017)의 2시간 */
export const TRANSFER_MARKET_CLOSE_MS = 2 * 60 * 60 * 1000;
/** 받는 사람 참조(recipientRef) 수명 10분 [가정](docs/features/transfer-refund.md §4) */
export const RECIPIENT_REF_TTL_MS = 10 * 60 * 1000;

export type TransferStatus = 'OFFERED' | 'ACCEPTED' | 'REJECTED' | 'WITHDRAWN' | 'EXPIRED' | 'RECLAIMED';
export type TransferWithdrawReason = 'SENDER' | 'ACCOUNT_DELETED' | 'DEPOSIT_ERROR' | 'EVENT_CANCELLED' | 'EVENT_POSTPONED' | 'FRAUD_LOCK';
/** 받는 사람에게 보이는 철회 까닭(openapi TransferOffer.withdrawReason). 부정 예매·탈퇴·입금 오류는 OTHER로 가린다(transfer-refund §4.1) */
export type PublicWithdrawReason = 'SENDER' | 'EVENT_CANCELLED' | 'EVENT_POSTPONED' | 'OTHER';
export function publicWithdrawReasonOf(reason: TransferWithdrawReason | undefined): PublicWithdrawReason {
  switch (reason) {
    case 'SENDER':
      return 'SENDER';
    case 'EVENT_CANCELLED':
      return 'EVENT_CANCELLED';
    case 'EVENT_POSTPONED':
      return 'EVENT_POSTPONED';
    default:
      return 'OTHER';
  }
}

/** 양도 요청 한 줄(docs/data.md `transfer_offer`). `offerId`는 요청의 Idempotency-Key다 */
export interface TransferOfferRecord {
  readonly offerId: string;
  readonly ticketId: string;
  readonly fromAccountId: string;
  readonly toAccountId: string;
  readonly status: TransferStatus;
  readonly withdrawReason?: TransferWithdrawReason;
  readonly expiresAtMs: number;
  readonly createdAtMs: number;
  readonly decidedAtMs?: number;
  /** 재인증 강도가 '요청만 함'이면 같은 트랜잭션에서 보낸 사람에게 약한 재인증 알림을 더한다 */
  readonly weakReauth?: boolean;
}

/** 판정에 쓰는 티켓의 칸만. 저장소가 행 잠금 안에서 읽어 넘긴다 */
export interface TransferTicketSnapshot {
  readonly ticketId: string;
  readonly accountId: string;
  readonly payerAccountId: string;
  readonly eventId: string;
  readonly status: TicketStatus;
  readonly transferPending: boolean;
  /** 매표소에서 종이 표로 바꿨다(ADR-0708). 종이를 든 사람이 들어가므로 넘기지 못한다 */
  readonly onPaper?: boolean;
  readonly eventStartsAtMs?: number;
  /** 회차의 입장 시작. 모르면 비운다 */
  readonly entryOpensAtMs?: number;
  /** entry_close.closed_at. 없으면 공연 시작 + 50시간을 쓴다(소유권 동결의 끝) */
  readonly entryClosesAtMs?: number;
  readonly fraudLockCaseId?: string;
  readonly fraudLockVersion?: number;
  /** 월렛 목록과 상세가 같은 값을 싣도록 저장소가 넘긴다 */
  readonly gateZone?: string;
  readonly seatLabel?: string;
  readonly bookingNo?: string;
}

/** 상세(GET /v1/tickets/{ticketId})가 싣는 칸(openapi Ticket). 주문 상세·판매자는 범위 밖이다 */
export interface TicketDetailView extends GateFields {
  readonly ticketId: string;
  readonly eventId: string;
  readonly status: TicketStatus;
  readonly transferable: boolean;
  readonly transferLocked: boolean;
  readonly transferLockExpiresAt: string | null;
  readonly transferDeadline?: string;
  readonly cancelDeadline?: string;
  readonly eventStartsAt?: string;
  readonly gateZone?: string;
  readonly seatLabel?: string;
  /** 받은 표는 null이다 */
  readonly bookingNumber?: string | null;
  /** 받은 표의 보낸 분 닉네임. identity가 답하지 못하면 '회원'으로 가린다. 결제자가 보유한 표는 null이다 */
  readonly receivedFromNickname: string | null;
  readonly pendingTransfer: { readonly offerId: string; readonly expiresAt: string } | null;
}

/** 받은 표의 보낸 분 자리(닉네임 원천이 없다, 계획 §6-8). identity가 답하지 못하면 이 값을 쓴다 */
export const RECEIVED_FROM_MASKED = '회원';
/** 입장 마감을 모를 때의 대체값: 공연 시작 + 50시간 [가정](transfer-refund §3.1, offline-gate §5) */
export const ENTRY_FREEZE_FALLBACK_MS = 50 * 60 * 60 * 1000;

/**
 * 상세 한 장. 양도 가능은 상품 양도 가능(원천 없음 → 참)·결제자 보유·마감 전·입장 시작 전·진행 중 요청 없음·잠금 없음이다.
 * 잠금·요청 칸은 보유자가 결제자일 때만 싣는다(받은 사람에게 결제자 사정을 보이지 않는다, transfer-refund §4.1).
 */
export function ticketDetailOf(
  t: TransferTicketSnapshot,
  o: {
    readonly nowMs: number;
    readonly openOffer?: { readonly offerId: string; readonly expiresAtMs: number };
    readonly lockActive: boolean;
    readonly lockExpiresAtMs?: number;
    /** 받은 표의 보낸 분 닉네임(가린 값). 없으면 '회원'. 결제자 보유 표는 null 고정 */
    readonly receivedFromNickname?: string | null;
    readonly gate: WalletGateFacts;
  },
): TicketDetailView {
  const starts = t.eventStartsAtMs;
  const close = marketCloseAtMs(t);
  const payerHolds = t.accountId === t.payerAccountId;
  const ended = ENDED_STATUSES.has(t.status);
  const beforeStart = beforeEntryStart(t, o.nowMs);
  const pendingOffer = payerHolds && o.openOffer !== undefined && o.openOffer.expiresAtMs > o.nowMs ? o.openOffer : undefined;
  const transferable =
    payerHolds &&
    !ended &&
    beforeStart &&
    (close === undefined || o.nowMs < close) &&
    !t.transferPending &&
    !t.onPaper &&
    t.status !== 'TRANSFER_PENDING' &&
    !o.lockActive &&
    pendingOffer === undefined;
  const locked = payerHolds && o.lockActive;
  return {
    ticketId: t.ticketId,
    eventId: t.eventId,
    status: t.status,
    transferable,
    transferLocked: locked,
    transferLockExpiresAt: locked && o.lockExpiresAtMs !== undefined ? new Date(o.lockExpiresAtMs).toISOString() : null,
    ...(close === undefined ? {} : { transferDeadline: new Date(close).toISOString() }),
    ...(starts === undefined ? {} : { cancelDeadline: new Date(starts).toISOString(), eventStartsAt: new Date(starts).toISOString() }),
    ...(t.gateZone === undefined || t.gateZone.trim() === '' ? {} : { gateZone: t.gateZone }),
    ...ticketLabelsOf(t, payerHolds),
    receivedFromNickname: payerHolds ? null : (o.receivedFromNickname ?? RECEIVED_FROM_MASKED),
    pendingTransfer: pendingOffer === undefined ? null : { offerId: pendingOffer.offerId, expiresAt: new Date(pendingOffer.expiresAtMs).toISOString() },
    ...gateFieldsOf(o.gate),
  };
}

/** 양도 마감 시각 = 공연 시작 2시간 전과 입장 시작 중 이른 때. 두 시각을 모두 모르면 undefined다(그때는 요청 자체를 막는다) */
export function marketCloseAtMs(t: EventTimes): number | undefined {
  const freezeAt = ownershipFreezeAtMs(t);
  if (freezeAt === Number.NEGATIVE_INFINITY) return undefined;
  return t.eventStartsAtMs === undefined ? freezeAt : Math.min(t.eventStartsAtMs - TRANSFER_MARKET_CLOSE_MS, freezeAt);
}

/** 받은 요청 목록 커서(`[만든 ms, 요청 ID]` JSON의 base64url). guidelines §3 불투명 커서 */
export interface TransferCursor {
  readonly createdAtMs: number;
  readonly offerId: string;
}
export function transferCursorOf(c: TransferCursor): string {
  return Buffer.from(JSON.stringify([c.createdAtMs, c.offerId]), 'utf8').toString('base64url');
}
/** JavaScript Date가 담을 수 있는 최대 ms(8.64e15). 넘으면 new Date·PostgreSQL timestamptz가 던진다 */
const MAX_DATE_MS = 8_640_000_000_000_000;
const CURSOR_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function parseTransferCursor(raw: string | undefined): TransferCursor | undefined {
  if (raw === undefined || !/^[A-Za-z0-9_-]+$/.test(raw)) return undefined;
  try {
    const v: unknown = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    if (!Array.isArray(v) || v.length !== 2) return undefined;
    if (typeof v[0] !== 'number' || !Number.isSafeInteger(v[0]) || v[0] < 0 || v[0] > MAX_DATE_MS) return undefined;
    if (typeof v[1] !== 'string' || !CURSOR_UUID.test(v[1])) return undefined;
    return { createdAtMs: v[0], offerId: v[1].toLowerCase() };
  } catch {
    return undefined;
  }
}

/** 요청 기한 = min(지금 + 48시간, 양도 마감). 마감이 없으면 48시간 */
export function offerExpiryMs(nowMs: number, t: EventTimes): number {
  const close = marketCloseAtMs(t);
  return close === undefined ? nowMs + TRANSFER_OFFER_TTL_MS : Math.min(nowMs + TRANSFER_OFFER_TTL_MS, close);
}

/** 소유권을 옮길 수 있는 때(입장 시작 전)인가. 입장 시작을 모르면 이르게 막는다(ownershipFreezeAtMs) */
export function beforeEntryStart(t: EventTimes, nowMs: number): boolean {
  return nowMs < ownershipFreezeAtMs(t);
}

/** 끝난 표(환급·무효·취소 접수·부정 표시). 양도·돌려주기 대상이 아니다 */
export const ENDED_STATUSES: ReadonlySet<TicketStatus> = new Set(['REFUNDED', 'VOIDED', 'CANCEL_REQUESTED', 'FLAGGED']);

export type CreateOfferRejection =
  | 'NOT_HOLDER'
  | 'SELF_TRANSFER'
  | 'REOFFER'
  | 'ENTRY_STARTED'
  | 'TRANSFER_CLOSED'
  | 'TRANSFER_LOCKED'
  | 'TRANSFER_PENDING'
  | 'ON_PAPER'
  | 'ALREADY_ENDED';

/**
 * 양도 요청을 만들 수 있는가(§3.1 허용 조건, §4.1 잠금). 차례: 찾기 → 재양도 → 끝남 → 입장 시작 → 마감 → 잠금 → 진행 중.
 * 받은 표(보유자 ≠ 결제자)를 결제자가 다시 요청하면 REOFFER(409), 다른 사람이 부르면 NOT_HOLDER(404)다.
 */
export function createOfferRejectionOf(
  t: TransferTicketSnapshot,
  o: { readonly callerAccountId: string; readonly recipientAccountId?: string; readonly nowMs: number; readonly lockActive: boolean; readonly entryRecorded?: boolean },
): CreateOfferRejection | undefined {
  // 보유자·결제자 검사가 먼저다. 비보유자가 자기에게 보내는 요청도 남의 표를 남에게 보내는 요청과 같은 404여야
  // 티켓 ID를 아는 사람이 422/404로 표 존재를 가르지 않는다(authz-matrix §4.1·§5.2).
  if (t.accountId !== o.callerAccountId) return t.payerAccountId === o.callerAccountId ? 'REOFFER' : 'NOT_HOLDER';
  if (t.payerAccountId !== o.callerAccountId) return 'REOFFER';
  // 자기 양도는 받는 사람 참조가 자기 계정이어도 막는다(수락이 자기 키를 폐기하고 ISSUE 첫 등록으로 재인증·24시간 통제를 우회하는 길)
  if (o.recipientAccountId !== undefined && o.recipientAccountId === o.callerAccountId) return 'SELF_TRANSFER';
  if (ENDED_STATUSES.has(t.status)) return 'ALREADY_ENDED';
  if (t.onPaper) return 'ON_PAPER';
  if (!beforeEntryStart(t, o.nowMs)) return 'ENTRY_STARTED';
  // 이미 들어간 표는 수락될 수 없으므로 요청도 만들지 않는다(offline-gate §5 '양도 요청·수락·…·스캔 수신 중 하나만')
  if (o.entryRecorded === true) return 'ENTRY_STARTED';
  const close = marketCloseAtMs(t);
  if (close !== undefined && o.nowMs >= close) return 'TRANSFER_CLOSED';
  // 잠금 판정은 지금 유효한 잠금(기한·입장 시작 반영)만 본다. 기한이 지난 사건 ID가 칸에 남아 있어도 잠금이 아니다(§4.1)
  if (o.lockActive) return 'TRANSFER_LOCKED';
  if (t.transferPending || t.status === 'TRANSFER_PENDING') return 'TRANSFER_PENDING';
  return undefined;
}

export type AcceptRejection = 'NOT_RECIPIENT' | 'NOT_OFFERED' | 'EXPIRED' | 'ENTRY_STARTED';

/** 받는 사람이 수락할 수 있는가. 이미 수락된 요청은 재생(성공)이고, 만료된 요청은 수락할 수 없다(R-T1) */
export function acceptRejectionOf(
  offer: TransferOfferRecord,
  o: EventTimes & { readonly accountId: string; readonly nowMs: number },
): AcceptRejection | undefined {
  if (offer.fromAccountId === offer.toAccountId) return 'NOT_OFFERED';
  if (offer.toAccountId !== o.accountId) return 'NOT_RECIPIENT';
  if (offer.status === 'ACCEPTED') return undefined;
  if (offer.status === 'EXPIRED') return 'EXPIRED';
  if (offer.status !== 'OFFERED') return 'NOT_OFFERED';
  if (o.nowMs >= offer.expiresAtMs) return 'EXPIRED';
  if (!beforeEntryStart(o, o.nowMs)) return 'ENTRY_STARTED';
  return undefined;
}

export type RejectRejection = 'NOT_RECIPIENT' | 'NOT_OFFERED' | 'EXPIRED' | 'ENTRY_STARTED';

/** 받는 사람이 거절할 수 있는가. 이미 거절된 요청은 재생(성공)이다(R-T21 ①) */
export function rejectRejectionOf(
  offer: TransferOfferRecord,
  o: EventTimes & { readonly accountId: string; readonly nowMs: number },
): RejectRejection | undefined {
  if (offer.toAccountId !== o.accountId) return 'NOT_RECIPIENT';
  if (offer.status === 'REJECTED') return undefined;
  if (offer.status === 'EXPIRED') return 'EXPIRED';
  if (offer.status !== 'OFFERED') return 'NOT_OFFERED';
  if (o.nowMs >= offer.expiresAtMs) return 'EXPIRED';
  if (!beforeEntryStart(o, o.nowMs)) return 'ENTRY_STARTED';
  return undefined;
}

export type WithdrawRejection = 'NOT_SENDER' | 'NOT_OFFERED';

/** 보낸 사람이 철회할 수 있는가. 이미 철회된 요청은 재생(성공)이다(R-T21 ①) */
export function withdrawRejectionOf(offer: TransferOfferRecord, o: { readonly accountId: string; readonly nowMs: number }): WithdrawRejection | undefined {
  if (offer.fromAccountId !== o.accountId) return 'NOT_SENDER';
  if (offer.status === 'WITHDRAWN') return undefined;
  if (offer.status !== 'OFFERED' && offer.status !== 'EXPIRED') return 'NOT_OFFERED';
  return undefined;
}

/** 입장 시작부터 마감까지 소유권 이전이 막힌다. 마감을 모르면 시작 + 50시간 [가정] */
export function ownershipFrozen(t: EventTimes, entryClosesAtMs: number | undefined, nowMs: number): boolean {
  const freezeAt = ownershipFreezeAtMs(t);
  if (nowMs < freezeAt) return false;
  // 입장 시작보다 이른 마감은 연기하기 전 날짜의 마감이라 이 입장의 끝이 아니다
  if (entryClosesAtMs !== undefined && entryClosesAtMs > freezeAt) return nowMs < entryClosesAtMs;
  const startsAtMs = t.eventStartsAtMs ?? t.entryOpensAtMs;
  return startsAtMs === undefined || nowMs < startsAtMs + ENTRY_FREEZE_FALLBACK_MS;
}

export type ReturnRejection = 'NOT_HOLDER' | 'PAYER_HOLDS' | 'ENTRY_STARTED' | 'ENTRY_RECORDED' | 'ALREADY_ENDED';

/**
 * 받은 보유자가 결제자에게 돌려줄 수 있는가(§3.1, R-T17). 결제자 본인이면 PAYER_HOLDS, 입장 동결(시작~마감) 중은 ENTRY_STARTED,
 * 입장 기록이 있으면 ENTRY_RECORDED다. 마감 뒤는 허용한다. 부정 예매 양도 잠금은 막지 않는다(ADR-0173 결정 3).
 */
export function returnRejectionOf(
  t: TransferTicketSnapshot,
  o: EventTimes & { readonly accountId: string; readonly nowMs: number; readonly entryClosesAtMs?: number; readonly entryRecorded: boolean },
): ReturnRejection | undefined {
  if (t.accountId !== o.accountId) return 'NOT_HOLDER';
  if (t.accountId === t.payerAccountId) return 'PAYER_HOLDS';
  if (ENDED_STATUSES.has(t.status)) return 'ALREADY_ENDED';
  if (ownershipFrozen(o, o.entryClosesAtMs, o.nowMs)) return 'ENTRY_STARTED';
  if (o.entryRecorded) return 'ENTRY_RECORDED';
  return undefined;
}

// ---- 받는 사람 참조(recipientRef) ----
// 서버가 10분짜리 암호문 참조를 만들고, 양도 요청은 그 참조만 받는다. 계정 ID가 그대로 드러나지 않게 AES-256-GCM으로 감싼다(RV-03).

interface RefPayload {
  readonly a: string;
  readonly e: number;
}

/** 비밀에서 32바이트 키를 만든다(서비스마다 다른 값, Secrets Manager) */
function recipientRefKey(secret: string): Buffer {
  return createHash('sha256').update(secret, 'utf8').digest();
}

/** 계정 ID·만료 시각을 AES-256-GCM으로 감싼 불투명 참조(iv‖암호문‖tag, base64url)를 만든다 */
export function signRecipientRef(o: { readonly secret: string; readonly accountId: string; readonly expiresAtMs: number }): string {
  const iv = Buffer.from(createHash('sha256').update(`${o.secret}:iv:${o.accountId}:${o.expiresAtMs}`, 'utf8').digest().subarray(0, 12));
  const cipher = createCipheriv('aes-256-gcm', recipientRefKey(o.secret), iv);
  const body = Buffer.concat([cipher.update(JSON.stringify({ a: o.accountId, e: o.expiresAtMs } satisfies RefPayload), 'utf8'), cipher.final()]);
  return [iv.toString('base64url'), body.toString('base64url'), cipher.getAuthTag().toString('base64url')].join('.');
}

/** 참조를 풀어 계정 ID를 돌려준다. 만료(지금 ≥ e)·변조·모양 오류는 undefined */
export function verifyRecipientRef(ref: string, o: { readonly secret: string; readonly nowMs: number }): string | undefined {
  const parts = ref.split('.');
  if (parts.length !== 3) return undefined;
  const [ivText, bodyText, tagText] = parts as [string, string, string];
  let plain: string;
  try {
    const decipher = createDecipheriv('aes-256-gcm', recipientRefKey(o.secret), Buffer.from(ivText, 'base64url'));
    decipher.setAuthTag(Buffer.from(tagText, 'base64url'));
    plain = Buffer.concat([decipher.update(Buffer.from(bodyText, 'base64url')), decipher.final()]).toString('utf8');
  } catch {
    return undefined;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(plain);
  } catch {
    return undefined;
  }
  if (typeof parsed !== 'object' || parsed === null) return undefined;
  const { a, e } = parsed as { a?: unknown; e?: unknown };
  if (typeof a !== 'string' || typeof e !== 'number' || !Number.isFinite(e)) return undefined;
  if (o.nowMs >= e) return undefined;
  return a;
}

// ---- 부정 예매 양도 잠금(TransferLockService, ADR-0171·ADR-0173) ----

export type TransferLockResult = 'LOCKED' | 'UNLOCKED' | 'OTHER_CASE' | 'ENTRY_STARTED' | 'TICKET_CLOSED' | 'UNCHANGED';

/**
 * 잠금을 이 표에 반영할지 가른다. 차례: 끝난 표 → 다른 사건 → 입장 시작(잠글 때만) → 이미 같은 판 이상.
 * 같은 사건의 더 큰 판만 반영하고, 같거나 작은 판은 아무것도 바꾸지 않는다(멱등, R-T31 ④).
 */
export function lockResultOf(
  t: TransferTicketSnapshot,
  o: { readonly caseId: string; readonly version: number; readonly locked: boolean; readonly nowMs: number; readonly entryRecorded: boolean },
): TransferLockResult {
  if (ENDED_STATUSES.has(t.status)) return 'TICKET_CLOSED';
  if (t.fraudLockCaseId !== undefined && t.fraudLockCaseId !== o.caseId) return 'OTHER_CASE';
  if (o.locked && entryStarted(t, o.nowMs)) return 'ENTRY_STARTED';
  if (t.fraudLockCaseId === o.caseId && (t.fraudLockVersion ?? 0) >= o.version) return 'UNCHANGED';
  if (!o.locked && t.fraudLockCaseId === undefined) return 'UNCHANGED';
  return o.locked ? 'LOCKED' : 'UNLOCKED';
}

/** 잠금이 지금 유효한가. 풀림(false)·최대 기한 도과·입장 시작은 유효하지 않다(ticket-svc가 스스로 푼다, R-T31 ⑨⑩) */
export function lockActiveAt(o: EventTimes & { readonly locked: boolean; readonly expiresAtMs: number; readonly nowMs: number }): boolean {
  if (!o.locked) return false;
  if (o.nowMs >= o.expiresAtMs) return false;
  return !entryStarted(o, o.nowMs);
}
