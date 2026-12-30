// F-06-3-notice 파트너 알림 메일(지급 연기·지급 문제·정산 계좌 변경·반품 요청·긴급 공지)의 순수 규칙과 저장 포트.
// 정본: docs/features/notify.md §4.16·§14 N-T38, docs/data.md partner_notification,
// docs/design/d5-screen-blueprint.md §6.10 '지급 연기 알림', ADR-0468, ADR-0518.
import { kstText } from './notice-text.js';
import type { PartnerInboxEntry, PayoutHoldReason } from './partner-inbox.js';
import { type UrgentNoticeMailVars, urgentNoticeMessage } from './partner-urgent-notice.js';

export type PartnerNoticeKind = 'PAYOUT_POSTPONED' | 'URGENT_NOTICE' | 'PAYOUT_ACCOUNT_CHANGED' | 'PAYOUT_FAILED' | 'PAYOUT_HELD' | 'MERCH_RETURN_REQUESTED' | 'BOX_OFFICE_UNSETTLED';
export interface PayoutPostponedMailVars {
  readonly payoutDate: string;
}
export interface PayoutAccountChangedMailVars {
  readonly changedAt: string;
  readonly holdUntil: string;
}
/** what은 어느 정산서인지 한 줄이다(공연 이름과 회차, 또는 상품 정산의 한 주) */
export interface PayoutTroubleMailVars {
  readonly what: string;
  readonly reason?: PayoutHoldReason;
}
export interface MerchReturnMailVars {
  readonly orderNumber: string;
}
export interface BoxOfficeUnsettledMailVars {
  /** 판매 설정에 제목이 없으면 빈 글 */
  readonly eventTitle: string;
}
export type PartnerNoticeStatus = 'PENDING' | 'RETRYING' | 'SENT' | 'DEAD' | 'EXPIRED';

export interface PartnerNoticeInput {
  /** `payout-postponed:{묶음 ID}:{판매자 ID}`·`urgent-notice:{공지 ID}:{판매자 ID}`·`box-office-unsettled:{회차 ID}:{판매자 ID}`. 기본 키라 같은 알림은 한 행이다 */
  readonly dedupKey: string;
  readonly kind: PartnerNoticeKind;
  /** 메일의 글을 만드는 값. 종류와의 짝은 넣는 쪽이 지킨다 */
  readonly vars: PayoutPostponedMailVars | UrgentNoticeMailVars | PayoutAccountChangedMailVars | PayoutTroubleMailVars | MerchReturnMailVars | BoxOfficeUnsettledMailVars;
  readonly promoterId: string;
  /** 쓸모 기한. 지급 연기는 미룬 지급일의 KST 자정 끝, 긴급 공지는 보낸 지 24시간 [가정] */
  readonly expiresAt: Date;
}

export interface PartnerNotice extends PartnerNoticeInput {
  readonly status: PartnerNoticeStatus;
  readonly attempts: number;
  readonly nextAttemptAt: Date;
  readonly leaseUntil: Date | null;
  readonly lastError: string | null;
  readonly providerMessageId: string | null;
  readonly createdAt: Date;
  readonly finishedAt: Date | null;
}

export interface PartnerNoticeResult {
  readonly status: PartnerNoticeStatus;
  readonly attempts: number;
  readonly nextAttemptAt: Date;
  readonly lastError: string | null;
  readonly providerMessageId: string | null;
  readonly finishedAt: Date | null;
}

export interface PartnerNoticeBacklog {
  /** 처리 중(PENDING·RETRYING) 행 가운데 가장 오래된 행의 만든 시각. 없으면 null */
  readonly oldestOpenAt: Date | null;
  /** 최근 24시간 [가정]에 DEAD·EXPIRED로 끝난 행 수 */
  readonly undelivered: number;
}

export interface PartnerNoticeStore {
  /** 처음 한 번만 행을 만든다. 같은 열쇠는 값도 상태도 바꾸지 않고 false를 준다. inbox가 있으면 행을 만들 때 같은 트랜잭션에서 알림함에도 넣는다(ADR-0509 결정 2) */
  insert(input: PartnerNoticeInput, now: Date, inbox?: PartnerInboxEntry): Promise<boolean>;
  find(dedupKey: string): Promise<PartnerNotice | undefined>;
  /** 판매자 표의 이메일을 보내는 순간에만 읽는다. 없는 판매자는 undefined, 비어 있으면 null이다 */
  promoterEmail(promoterId: string): Promise<{ email: string | null } | undefined>;
  /** 보낼 때가 된 열린 행을 상한까지 임대한다. 다른 워커가 쥔 행은 건너뛴다 */
  leaseDue(now: Date, limit: number, leaseMs: number): Promise<PartnerNotice[]>;
  /** 임대를 여전히 쥔 열린 행의 결과만 적는다. 늦은 결과는 버리고 false를 준다 */
  record(row: PartnerNotice, result: PartnerNoticeResult): Promise<boolean>;
  backlog(now: Date): Promise<PartnerNoticeBacklog>;
}

export const PARTNER_NOTICE_KEY_PREFIX = 'payout-postponed:';
export const boxOfficeNoticeKeyOf = (eventId: string, promoterId: string): string => `box-office-unsettled:${eventId}:${promoterId}`;
/** 끝나지 않은 매표소 판매 알림의 쓸모 기한 24시간 [가정]. 그 뒤에는 알림함으로 본다 */
export const BOX_OFFICE_NOTICE_TTL_MS = 86_400_000;
export const partnerNoticeKeyOf = (batchId: string, promoterId: string): string => `${PARTNER_NOTICE_KEY_PREFIX}${batchId}:${promoterId}`;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const WEEKDAY = ['일', '월', '화', '수', '목', '금', '토'] as const;
const DAY_MS = 86_400_000;

/** 실제 있는 날짜(YYYY-MM-DD)인가. 시각이 붙은 글·없는 날짜·줄바꿈을 막는다 */
export function isPartnerPayoutDate(value: string): value is string {
  const m = DATE.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  const at = new Date(Date.UTC(y, mo - 1, d));
  return at.getUTCFullYear() === y && at.getUTCMonth() === mo - 1 && at.getUTCDate() === d;
}

/** 중복 열쇠가 `payout-postponed:{UUID}:{UUID}` 꼴이고 뒤의 UUID가 promoterId와 같은가 */
export function isPartnerNoticeIdFor(noticeId: string, promoterId: string): boolean {
  if (!noticeId.startsWith(PARTNER_NOTICE_KEY_PREFIX)) return false;
  const parts = noticeId.slice(PARTNER_NOTICE_KEY_PREFIX.length).split(':');
  if (parts.length !== 2) return false;
  const [batchId, keyPromoterId] = parts;
  return UUID.test(batchId!) && UUID.test(keyPromoterId!) && keyPromoterId!.toLowerCase() === promoterId.toLowerCase();
}

/** 미룬 지급일의 KST 자정 끝. 그 시각부터는 보내지 않고 EXPIRED로 끝낸다 */
export function partnerNoticeExpiresAt(payoutDate: string): Date {
  return new Date(Date.parse(`${payoutDate}T00:00:00+09:00`) + DAY_MS);
}

/** d5 §6.10 지급 연기 알림 문안. 바뀌는 값은 검사한 날짜 하나뿐이다 */
export function partnerPostponedMessage(vars: PayoutPostponedMailVars): { subject: string; body: string } {
  const m = DATE.exec(vars.payoutDate);
  if (!m) throw new Error('파트너 알림 날짜가 YYYY-MM-DD가 아니다');
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const weekday = WEEKDAY[new Date(Date.UTC(y, mo - 1, d)).getUTCDay()]!;
  return {
    subject: `[PEAKET] 정산 지급일이 ${mo}월 ${d}일(${weekday})로 바뀌었습니다`,
    body: `지급 처리가 마감 시각까지 끝나지 않아 정산 지급일이 ${y}년 ${mo}월 ${d}일(${weekday})로 미뤄졌습니다. 정산서의 지급액은 바뀌지 않았고, 따로 하실 일은 없습니다. 자세한 내용은 파트너 콘솔의 정산 화면에서 확인해 주세요. 궁금한 점은 파트너 지원으로 문의해 주세요.`,
  };
}

const SEE_CONSOLE = '자세한 내용은 파트너 콘솔에서 확인해 주세요. 궁금한 점은 파트너 지원으로 문의해 주세요.';

function payoutAccountChangedMessage(v: PayoutAccountChangedMailVars): { subject: string; body: string } {
  // 첫 계좌 등록에는 지급 보류가 없다(ADR-0674 결정 3)
  const isFirstAccount = Date.parse(v.holdUntil) <= Date.parse(v.changedAt);
  if (isFirstAccount) {
    return {
      subject: '[PEAKET] 정산 계좌가 등록되었습니다',
      body: `${kstText(v.changedAt)}에 정산금을 받을 계좌가 등록되었습니다. 다음 정산부터 이 계좌로 보냅니다.\n\n직접 등록하지 않으셨다면 다른 사람이 파트너 계정을 쓰고 있을 수 있습니다. 바로 비밀번호를 바꾸고 파트너 지원으로 알려 주세요.`,
    };
  }
  return {
    subject: '[PEAKET] 정산 계좌가 바뀌었습니다',
    body: `${kstText(v.changedAt)}에 정산금을 받는 계좌가 바뀌었습니다. 안전을 위해 ${kstText(v.holdUntil)}까지는 새 계좌로 지급하지 않습니다.\n\n직접 바꾸지 않으셨다면 다른 사람이 파트너 계정을 쓰고 있을 수 있습니다. 바로 비밀번호를 바꾸고 파트너 지원으로 알려 주세요. 보류가 끝나기 전에 알려 주시면 지급을 막을 수 있습니다.`,
  };
}

/** 파트너가 해야 할 일. 우리가 처리하는 까닭이면 기다리면 된다고 말한다 */
const HOLD_GUIDE: Readonly<Record<PayoutHoldReason, string>> = {
  KYC: '결제사의 판매자 확인이 끝나지 않아 지급하지 못했습니다. 결제사가 요청한 서류나 정보를 내 주시면 확인이 끝난 뒤 지급합니다.',
  ACCOUNT_MISMATCH: '결제사에 등록된 정산 계좌의 예금주가 판매자 정보와 달라 지급을 멈췄습니다. 정산 계좌를 확인해 주세요.',
  BALANCE: '지급 준비가 끝나지 않아 지급이 늦어지고 있습니다. 따로 하실 일은 없습니다.',
  SALE_SUSPENDED: '판매가 중지된 공연이라 확인이 끝날 때까지 지급을 멈췄습니다.',
  RECALCULATION: '환불이나 정정이 생겨 정산서를 다시 계산하고 있습니다. 새 정산서가 나오면 알려 드립니다.',
};

function payoutTroubleMessage(v: PayoutTroubleMailVars): { subject: string; body: string } {
  return v.reason
    ? { subject: '[PEAKET] 정산금 지급을 보류했습니다', body: `${v.what}\n\n${HOLD_GUIDE[v.reason]}\n\n${SEE_CONSOLE}` }
    : { subject: '[PEAKET] 정산금을 보내지 못했습니다', body: `${v.what}\n\n은행이나 결제사가 지급을 받아들이지 않았습니다. 운영팀이 까닭을 확인하고 다시 보냅니다. 정산 계좌가 바르게 등록되어 있는지 확인해 주세요.\n\n${SEE_CONSOLE}` };
}

function merchReturnMessage(v: MerchReturnMailVars): { subject: string; body: string } {
  return {
    subject: '[PEAKET] 반품 요청이 들어왔습니다',
    body: `상품 주문 ${v.orderNumber}에 반품 요청이 들어왔습니다. 돌아온 상품을 받으면 파트너 콘솔의 상품 주문에서 도착을 확인해 주세요. 7일 안에 확인하지 않으면 고객센터가 이어서 처리합니다.\n\n${SEE_CONSOLE}`,
  };
}

export function boxOfficeUnsettledMessage({ eventTitle }: BoxOfficeUnsettledMailVars): { subject: string; body: string } {
  const event = eventTitle === '' ? '공연' : `'${eventTitle}'`;
  return {
    subject: '[PEAKET] 매표소에 끝나지 않은 판매가 있습니다',
    body: `${event}의 매표소 판매 가운데 결제나 표 만들기가 끝나지 않은 것이 있습니다. PEAKET이 결제사에 확인해 마무리합니다. 그때까지 매표소는 마감되지 않고, 그 좌석은 다시 팔지 않습니다. 따로 하실 일은 없습니다. 자세한 내용은 파트너 콘솔의 현장 운영 화면에서 확인해 주세요.`,
  };
}

export function partnerNoticeMessage({ kind, vars }: Pick<PartnerNoticeInput, 'kind' | 'vars'>): { subject: string; body: string } {
  switch (kind) {
    case 'PAYOUT_POSTPONED':
      return partnerPostponedMessage(vars as PayoutPostponedMailVars);
    case 'URGENT_NOTICE':
      return urgentNoticeMessage(vars as UrgentNoticeMailVars);
    case 'PAYOUT_ACCOUNT_CHANGED':
      return payoutAccountChangedMessage(vars as PayoutAccountChangedMailVars);
    case 'PAYOUT_FAILED':
    case 'PAYOUT_HELD':
      return payoutTroubleMessage(vars as PayoutTroubleMailVars);
    case 'MERCH_RETURN_REQUESTED':
      return merchReturnMessage(vars as MerchReturnMailVars);
    case 'BOX_OFFICE_UNSETTLED':
      return boxOfficeUnsettledMessage(vars as BoxOfficeUnsettledMailVars);
    default:
      // 이 판보다 새 코드가 넣은 종류다. 엉뚱한 글을 보내지 않고 새 판의 워커에 맡긴다
      throw new Error('모르는 파트너 알림 종류다');
  }
}
