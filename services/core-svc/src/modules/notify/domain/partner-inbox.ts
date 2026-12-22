// 파트너 콘솔 알림함(SCR-062, ADR-0509)의 순수 규칙과 포트.
// 정본: docs/features/notify.md §4.17, docs/data.md partner_inbox·partner_inbox_read, docs/api/openapi.yaml listPartnerNotifications.
// 글을 저장하지 않고 종류와 값만 둔다. 이메일·전화·계좌·금액·웹훅 주소·비밀은 값에 싣지 않는다.
import { decodeNotificationInboxCursor, encodeNotificationInboxCursor, type NotificationInboxCursor } from './notification-inbox.js';

export const PARTNER_INBOX_KINDS = ['SALE_REVIEW_APPROVED', 'SALE_REVIEW_REJECTED', 'SELLER_CHANGE_DECIDED', 'WEBHOOK_DELIVERY_FAILED', 'WEBHOOK_DISABLED', 'PAYOUT_POSTPONED'] as const;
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

export interface PartnerInboxStore {
  /** 새것부터(만든 시각, ID 내림차순) */
  list(who: PartnerInboxReaderId, q: { readonly cursor: NotificationInboxCursor | null; readonly limit: number }): Promise<PartnerInboxRow[]>;
  /** 이 사람이 읽지 않은 수. max에서 세기를 멈춘다 */
  countUnread(who: PartnerInboxReaderId, max: number): Promise<number>;
  /** 이 판매자의 알림이면 읽음을 적고 true. 이미 읽었으면 처음 시각을 둔다 */
  markRead(who: PartnerInboxReaderId, notificationId: string, now: Date): Promise<boolean>;
  /** now까지 생긴 알림을 모두 읽음으로 적는다. 이미 읽은 것의 시각은 그대로다 */
  markAllRead(who: PartnerInboxReaderId, now: Date): Promise<void>;
}

/** 새로 생긴 알림을 세는 곳(partner_inbox_created_total). 트랜잭션이 커밋된 뒤에만 부른다 */
export interface PartnerInboxSignals {
  created(kind: PartnerInboxKind): void;
}

export const PARTNER_INBOX_LIMIT_DEFAULT = 20;
/** 읽지 않은 수를 세는 상한. 화면은 이 값부터 99+로 보인다 */
export const PARTNER_INBOX_UNREAD_CAP = 100;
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
  const cursor = decodeNotificationInboxCursor(raw);
  return cursor === null || Number.isNaN(cursor.createdAt.getTime()) ? null : cursor;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isPartnerInboxId = (id: string): boolean => UUID.test(id);
