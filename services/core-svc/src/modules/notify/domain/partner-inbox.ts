// 파트너 콘솔 알림함(SCR-062, ADR-0509)의 순수 규칙과 포트.
// 정본: docs/features/notify.md §4.17, docs/data.md partner_inbox·partner_inbox_read, docs/api/openapi.yaml listPartnerNotifications.
// 글을 저장하지 않고 종류와 값만 둔다(운영자가 쓴 긴급 공지만 제목·본문을 값으로 싣는다, ADR-0518 결정 4). 이메일·전화·계좌·금액·웹훅 주소·비밀은 값에 싣지 않는다.
import { decodeNotificationInboxCursor, encodeNotificationInboxCursor, type NotificationInboxCursor } from './notification-inbox.js';

export const PARTNER_INBOX_KINDS = [
  'SALE_REVIEW_APPROVED',
  'SALE_REVIEW_REJECTED',
  'SELLER_CHANGE_DECIDED',
  'WEBHOOK_DELIVERY_FAILED',
  'WEBHOOK_DISABLED',
  'PAYOUT_POSTPONED',
  'SETTLEMENT_NOTIFIED',
  'PAYOUT_COMPLETED',
  'EVENT_CANCELLATION_DECIDED',
  'URGENT_NOTICE',
  'PRODUCTION_IMAGE_TAKEN_DOWN',
  'PRODUCTION_IMAGE_RESTORED',
  'PAYOUT_ACCOUNT_CHANGED',
  'PAYOUT_FAILED',
  'PAYOUT_HELD',
  'MERCH_RETURN_REQUESTED',
  'BOX_OFFICE_UNSETTLED',
  'EVENT_OPEN_DELAYED',
  'EXTRA_OPEN_CANCELLED',
] as const;
export type PartnerInboxKind = (typeof PARTNER_INBOX_KINDS)[number];
export type PartnerInboxVars = Readonly<Record<string, string | boolean>>;

/** 넣을 알림 한 줄. 같은 판매자의 같은 logicalKey는 처음 한 줄만 남는다 */
export interface PartnerInboxEntry {
  readonly promoterId: string;
  readonly logicalKey: string;
  readonly kind: PartnerInboxKind;
  readonly vars: PartnerInboxVars;
  /** 화면이 가는 곳을 정하는 ID(공연·웹훅 주소). 없으면 null */
  readonly targetId: string | null;
  readonly createdAt: Date;
}

/** 읽은 알림 한 줄. readAt은 묻는 사람의 것이다. 앞으로 늘어날 종류도 그대로 준다 */
export interface PartnerInboxRow {
  readonly id: string;
  readonly kind: string;
  readonly vars: PartnerInboxVars;
  readonly targetId: string | null;
  readonly createdAt: Date;
  readonly readAt: Date | null;
}

/** 알림함을 부른 사람. 판매자는 세션의 테넌트다 */
export interface PartnerInboxReaderId {
  readonly promoterId: string;
  readonly accountId: string;
}

export interface PartnerInboxUnread {
  readonly count: number;
  readonly urgent: PartnerInboxRow | null;
}

export interface PartnerInboxStore {
  /** 새것부터(만든 시각, ID 내림차순) */
  list(who: PartnerInboxReaderId, q: { readonly cursor: NotificationInboxCursor | null; readonly limit: number }): Promise<PartnerInboxRow[]>;
  /**
   * 이 사람이 읽지 않은 수(max에서 세기를 멈춘다)와 지금 띄울 긴급 공지.
   * urgent는 popupSince 뒤에 보낸 팝업 공지 가운데 가장 최근 것이고, 이 사람이 그것을 읽었으면 앞선 것이 있어도 null이다(ADR-0518 결정 5)
   */
  readUnread(who: PartnerInboxReaderId, q: { readonly max: number; readonly popupSince: Date }): Promise<PartnerInboxUnread>;
  /** 이 판매자의 알림이면 읽음을 적고 true. 이미 읽었으면 처음 시각을 둔다 */
  markRead(who: PartnerInboxReaderId, notificationId: string, now: Date): Promise<boolean>;
  /** now까지 생긴 알림을 모두 읽음으로 적는다. 이미 읽은 것의 시각은 그대로다 */
  markAllRead(who: PartnerInboxReaderId, now: Date): Promise<void>;
}

/** 다른 서비스에서 정해진 일(정산·취소 판정)의 알림을 넣는 곳. core-svc에는 함께 바뀌는 표가 없어 넣기 하나가 한 트랜잭션이다 */
export interface PartnerInboxWriter {
  /** 새로 넣었으면 true, 같은 논리 열쇠가 이미 있으면 false */
  insert(entry: PartnerInboxEntry): Promise<boolean>;
}

/** 알림에 싣는 회차의 정보. 보내는 쪽의 값을 믿지 않고 core-svc가 제 표에서 읽는다(ADR-0517 결정 4) */
export interface PartnerInboxRound {
  readonly eventId: string;
  readonly productionId: string;
  readonly promoterId: string;
  readonly productionTitle: string;
  readonly startsAt: Date;
}
export interface PartnerInboxSubjects {
  findRound(eventId: string): Promise<PartnerInboxRound | undefined>;
  hasSeller(promoterId: string): Promise<boolean>;
}

/** 새로 생긴 알림을 세는 곳(partner_inbox_created_total). 트랜잭션이 커밋된 뒤에만 부른다 */
export interface PartnerInboxSignals {
  created(kind: PartnerInboxKind): void;
}

export const PARTNER_INBOX_LIMIT_DEFAULT = 20;
/** 읽지 않은 수를 세는 상한. 화면은 이 값부터 99+로 보인다 */
export const PARTNER_INBOX_UNREAD_CAP = 100;
/** 보낸 지 이만큼 [가정] 지난 긴급 공지는 팝업으로 띄우지 않는다(ADR-0518 결정 5) */
export const PARTNER_INBOX_POPUP_MS = 24 * 60 * 60 * 1000;
/** 보관 기간 [가정](ADR-0509 결정 8) */
export const PARTNER_INBOX_RETENTION_DAYS = 90;
/** 반려 사유를 싣는 글자 수 */
const REASON_MAX = 200;
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** 글자(코드 포인트)로 자른다. UTF-16 단위로 자르면 이모지가 반으로 갈라진다 */
const cut = (text: string, max: number): string => [...text].slice(0, max).join('');
const kstDate = (at: Date): string => new Date(at.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10);

interface SaleReviewDecision {
  readonly promoterId: string;
  readonly productionId: string;
  readonly productionTitle: string;
  /** 이미 승인된 적이 있는 공연의 변경 심사인가 */
  readonly reapproval: boolean;
  readonly decidedAt: Date;
}

export const saleReviewApprovedEntry = (d: SaleReviewDecision): PartnerInboxEntry => ({
  promoterId: d.promoterId,
  logicalKey: `sale-review-approved:${d.productionId}:${d.decidedAt.toISOString()}`,
  kind: 'SALE_REVIEW_APPROVED',
  vars: { productionTitle: d.productionTitle, reapproval: d.reapproval },
  targetId: d.productionId,
  createdAt: d.decidedAt,
});

export const saleReviewRejectedEntry = (d: SaleReviewDecision & { readonly reason: string }): PartnerInboxEntry => ({
  promoterId: d.promoterId,
  logicalKey: `sale-review-rejected:${d.productionId}:${d.decidedAt.toISOString()}`,
  kind: 'SALE_REVIEW_REJECTED',
  vars: { productionTitle: d.productionTitle, reason: cut(d.reason, REASON_MAX), reapproval: d.reapproval },
  targetId: d.productionId,
  createdAt: d.decidedAt,
});

/** 관제가 회차의 오픈을 미뤘다(ADR-0706). 미룰 때마다 한 번이다 */
export const eventOpenDelayedEntry = (d: { readonly delayId: string; readonly promoterId: string; readonly productionId: string; readonly productionTitle: string; readonly startsAt: Date; readonly fromOpenAt: Date; readonly openAt: Date; readonly reason: string; readonly delayedAt: Date }): PartnerInboxEntry => ({
  promoterId: d.promoterId,
  logicalKey: `event-open-delayed:${d.delayId}`,
  kind: 'EVENT_OPEN_DELAYED',
  vars: { productionTitle: d.productionTitle, startsAt: d.startsAt.toISOString(), fromOpenAt: d.fromOpenAt.toISOString(), openAt: d.openAt.toISOString(), reason: cut(d.reason, REASON_MAX) },
  targetId: d.productionId,
  createdAt: d.delayedAt,
});

/** 관제가 파트너의 추가 오픈을 취소했다(ADR-0707) */
export const extraOpenCancelledEntry = (d: { readonly extraOpenId: string; readonly eventId: string; readonly promoterId: string; readonly productionId: string; readonly productionTitle: string; readonly startsAt: Date; readonly openAt: Date; readonly reason: string; readonly cancelledAt: Date }): PartnerInboxEntry => ({
  promoterId: d.promoterId,
  logicalKey: `extra-open-cancelled:${d.extraOpenId}`,
  kind: 'EXTRA_OPEN_CANCELLED',
  vars: { productionTitle: d.productionTitle, eventId: d.eventId, startsAt: d.startsAt.toISOString(), openAt: d.openAt.toISOString(), reason: cut(d.reason, REASON_MAX) },
  targetId: d.productionId,
  createdAt: d.cancelledAt,
});

/** 권한 시간이 끝났는데 매표소 판매가 끝나지 않았다(ADR-0690, docs/features/box-office.md §8.2). 회차마다 한 번이다 */
export const boxOfficeUnsettledEntry = (d: { readonly noticeId: string; readonly round: PartnerInboxRound; readonly receivedAt: Date }): PartnerInboxEntry => ({
  promoterId: d.round.promoterId,
  logicalKey: d.noticeId,
  kind: 'BOX_OFFICE_UNSETTLED',
  vars: roundVars(d.round),
  targetId: d.round.productionId,
  createdAt: d.receivedAt,
});

/** 관제가 공연 그림 한 장을 내렸거나 되돌렸다(ADR-0582 결정 6). 까닭은 운영자가 쓴 글이다 */
export const productionImageModeratedEntry = (d: {
  readonly promoterId: string;
  readonly productionId: string;
  readonly productionTitle: string;
  readonly takedownId: string;
  readonly imageKind: 'POSTER' | 'DETAIL';
  readonly basis: 'LEGAL_REPORT' | 'RIGHTS' | 'POLICY';
  readonly reason: string;
  readonly restored: boolean;
  readonly at: Date;
}): PartnerInboxEntry => ({
  promoterId: d.promoterId,
  logicalKey: `production-image-${d.restored ? 'restored' : 'taken-down'}:${d.takedownId}`,
  kind: d.restored ? 'PRODUCTION_IMAGE_RESTORED' : 'PRODUCTION_IMAGE_TAKEN_DOWN',
  vars: { productionTitle: d.productionTitle, imageKind: d.imageKind, basis: d.basis, reason: cut(d.reason, REASON_MAX) },
  targetId: d.productionId,
  createdAt: d.at,
});

/** 운영자가 쓴 사유는 싣지 않는다. 판매자 정보 화면이 보인다 */
export const sellerChangeDecidedEntry = (d: { readonly promoterId: string; readonly requestId: string; readonly result: 'APPROVED' | 'REJECTED'; readonly decidedAt: Date }): PartnerInboxEntry => ({
  promoterId: d.promoterId,
  logicalKey: `seller-change:${d.requestId}`,
  kind: 'SELLER_CHANGE_DECIDED',
  vars: { result: d.result },
  targetId: null,
  createdAt: d.decidedAt,
});

/** 주소 하나에 하루(KST) 한 줄이다(ADR-0509 결정 5) */
export const webhookDeliveryFailedEntry = (d: { readonly promoterId: string; readonly endpointId: string; readonly failedAt: Date }): PartnerInboxEntry => {
  const date = kstDate(d.failedAt);
  return { promoterId: d.promoterId, logicalKey: `webhook-failed:${d.endpointId}:${date}`, kind: 'WEBHOOK_DELIVERY_FAILED', vars: { date }, targetId: d.endpointId, createdAt: d.failedAt };
};

export const webhookDisabledEntry = (d: { readonly promoterId: string; readonly endpointId: string; readonly disabledAt: Date }): PartnerInboxEntry => ({
  promoterId: d.promoterId,
  logicalKey: `webhook-disabled:${d.endpointId}:${d.disabledAt.toISOString()}`,
  kind: 'WEBHOOK_DISABLED',
  vars: {},
  targetId: d.endpointId,
  createdAt: d.disabledAt,
});

/** noticeId는 ops-svc가 보낸 중복 열쇠다. `payout-postponed:`로 시작해 다른 종류의 열쇠와 겹치지 않는다 */
export const payoutPostponedEntry = (d: { readonly promoterId: string; readonly noticeId: string; readonly payoutDate: string; readonly receivedAt: Date }): PartnerInboxEntry => ({
  promoterId: d.promoterId,
  logicalKey: d.noticeId,
  kind: 'PAYOUT_POSTPONED',
  vars: { payoutDate: d.payoutDate },
  targetId: null,
  createdAt: d.receivedAt,
});

/** 정산서를 알린 까닭(asyncapi SettlementEvent.noticeReason) */
export const STATEMENT_NOTICE_REASONS = ['FIRST', 'REVISED', 'DISPUTE_DISMISSED'] as const;
export type StatementNoticeReason = (typeof STATEMENT_NOTICE_REASONS)[number];

/** 까닭이 없거나 모르는 값이면 판본으로 가른다(ADR-0517 결정 2) */
export function statementNoticeReasonOf(raw: unknown, revision: number | undefined): StatementNoticeReason {
  const known = STATEMENT_NOTICE_REASONS.find((r) => r === raw);
  return known ?? ((revision ?? 1) >= 2 ? 'REVISED' : 'FIRST');
}

/** 정산서가 가리키는 것: 회차 하나이거나 상품 정산의 한 주 */
export type StatementSubject = { readonly round: PartnerInboxRound } | { readonly periodStart: string; readonly periodEnd: string };

interface SettlementOccurrence {
  readonly promoterId: string;
  readonly eventKey: string;
  readonly occurredAt: Date;
  readonly subject: StatementSubject;
}

const roundVars = (r: PartnerInboxRound) => ({ productionTitle: r.productionTitle, eventId: r.eventId, startsAt: r.startsAt.toISOString() });
const statementVars = (s: StatementSubject): PartnerInboxVars =>
  'round' in s ? { statementKind: 'EVENT', ...roundVars(s.round) } : { statementKind: 'PRODUCT', periodStart: s.periodStart, periodEnd: s.periodEnd };

const settlementEntry = (kind: 'SETTLEMENT_NOTIFIED' | 'PAYOUT_COMPLETED' | 'PAYOUT_FAILED' | 'PAYOUT_HELD', o: SettlementOccurrence, vars: PartnerInboxVars): PartnerInboxEntry => ({
  promoterId: o.promoterId,
  logicalKey: `settlement:${o.eventKey}`,
  kind,
  vars: { ...statementVars(o.subject), ...vars },
  targetId: 'round' in o.subject ? o.subject.round.productionId : null,
  createdAt: o.occurredAt,
});

/** 금액·결제사·정산서 ID는 싣지 않는다. 정산 화면이 보인다(ADR-0517 결정 5) */
export const settlementNotifiedEntry = (o: SettlementOccurrence & { readonly reason: StatementNoticeReason }): PartnerInboxEntry => settlementEntry('SETTLEMENT_NOTIFIED', o, { reason: o.reason });
export const payoutCompletedEntry = (o: SettlementOccurrence): PartnerInboxEntry => settlementEntry('PAYOUT_COMPLETED', o, {});

/** 파트너가 알아야 하는 지급 보류의 까닭(ADR-0682). 파트너가 계좌를 바꿔 생긴 보류는 그 알림이 따로 가므로 뺀다 */
export const PAYOUT_HOLD_REASONS = ['KYC', 'BALANCE', 'ACCOUNT_MISMATCH', 'SALE_SUSPENDED', 'RECALCULATION'] as const;
export type PayoutHoldReason = (typeof PAYOUT_HOLD_REASONS)[number];

export const payoutFailedEntry = (o: SettlementOccurrence): PartnerInboxEntry => settlementEntry('PAYOUT_FAILED', o, {});
export const payoutHeldEntry = (o: SettlementOccurrence & { readonly reason: PayoutHoldReason }): PartnerInboxEntry => settlementEntry('PAYOUT_HELD', o, { reason: o.reason });

/** 은행과 계좌번호는 싣지 않는다. 정산 계좌 화면이 보인다 */
export const payoutAccountChangedEntry = (d: { readonly promoterId: string; readonly noticeId: string; readonly changedAt: Date; readonly holdUntil: Date }): PartnerInboxEntry => ({
  promoterId: d.promoterId,
  logicalKey: d.noticeId,
  kind: 'PAYOUT_ACCOUNT_CHANGED',
  vars: { changedAt: d.changedAt.toISOString(), holdUntil: d.holdUntil.toISOString() },
  targetId: null,
  createdAt: d.changedAt,
});

/** 구매자의 이름·연락처와 반품 사유는 싣지 않는다. 주문 화면이 보인다 */
export const merchReturnRequestedEntry = (d: { readonly promoterId: string; readonly noticeId: string; readonly orderId: string; readonly orderNumber: string; readonly requestedAt: Date }): PartnerInboxEntry => ({
  promoterId: d.promoterId,
  logicalKey: d.noticeId,
  kind: 'MERCH_RETURN_REQUESTED',
  vars: { orderNumber: d.orderNumber },
  targetId: d.orderId,
  createdAt: d.requestedAt,
});

/** ops-svc가 끝낸 회차 취소·연기 요청의 결과. 내부 판정 사유·판정자·귀책은 받지 않는다 */
export type EventCancellationOutcome =
  | { readonly requestKind: 'CANCEL' | 'POSTPONE'; readonly result: 'REJECTED'; readonly reason: string }
  | { readonly requestKind: 'CANCEL'; readonly result: 'CONFIRMED' }
  | { readonly requestKind: 'POSTPONE'; readonly result: 'CONFIRMED'; readonly newStartsAt: Date };

function outcomeVars(o: EventCancellationOutcome): PartnerInboxVars {
  const common = { requestKind: o.requestKind, result: o.result };
  if (o.result === 'REJECTED') return { ...common, reason: cut(o.reason, REASON_MAX) };
  return o.requestKind === 'POSTPONE' ? { ...common, newStartsAt: o.newStartsAt.toISOString() } : common;
}

export const eventCancellationDecidedEntry = (d: { readonly requestId: string; readonly round: PartnerInboxRound; readonly outcome: EventCancellationOutcome; readonly receivedAt: Date }): PartnerInboxEntry => ({
  promoterId: d.round.promoterId,
  logicalKey: `event-cancellation:${d.requestId}:${d.outcome.result}`,
  kind: 'EVENT_CANCELLATION_DECIDED',
  vars: { ...outcomeVars(d.outcome), ...roundVars(d.round) },
  targetId: d.round.productionId,
  createdAt: d.receivedAt,
});

export interface PartnerInboxItemView {
  readonly notificationId: string;
  readonly kind: string;
  readonly vars: PartnerInboxVars;
  readonly targetId: string | null;
  readonly createdAt: string;
  readonly readAt: string | null;
}

export const partnerInboxItemView = (r: PartnerInboxRow): PartnerInboxItemView => ({
  notificationId: r.id,
  kind: r.kind,
  vars: r.vars,
  targetId: r.targetId,
  createdAt: r.createdAt.toISOString(),
  readAt: r.readAt === null ? null : r.readAt.toISOString(),
});

export const encodePartnerInboxCursor = (r: Pick<PartnerInboxRow, 'createdAt' | 'id'>): string => encodeNotificationInboxCursor(r);

/** 틀린 커서는 null이다. 꼴은 팬 알림함과 같고, Date가 담지 못하는 큰 시각도 틀린 것으로 본다 */
export function decodePartnerInboxCursor(raw: string): NotificationInboxCursor | null {
  return decodeNotificationInboxCursor(raw);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isPartnerInboxId = (id: string): boolean => UUID.test(id);
