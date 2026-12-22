// F-06-3-notice 파트너 알림(지급 연기·긴급 공지)의 순수 규칙과 저장 포트.
// 정본: docs/features/notify.md §4.16·§14 N-T38, docs/data.md partner_notification,
// docs/design/d5-screen-blueprint.md §6.10 '지급 연기 알림', ADR-0468, ADR-0518.
import type { PartnerInboxEntry } from './partner-inbox.js';
import { type UrgentNoticeMailVars, urgentNoticeMessage } from './partner-urgent-notice.js';

export type PartnerNoticeKind = 'PAYOUT_POSTPONED' | 'URGENT_NOTICE';
export interface PayoutPostponedMailVars {
  readonly payoutDate: string;
}
export type PartnerNoticeStatus = 'PENDING' | 'RETRYING' | 'SENT' | 'DEAD' | 'EXPIRED';

export interface PartnerNoticeInput {
  /** `payout-postponed:{묶음 ID}:{판매자 ID}`·`urgent-notice:{공지 ID}:{판매자 ID}`. 기본 키라 같은 알림은 한 행이다 */
  readonly dedupKey: string;
  readonly kind: PartnerNoticeKind;
  /** 메일의 글을 만드는 값. 종류와의 짝은 넣는 쪽이 지킨다 */
  readonly vars: PayoutPostponedMailVars | UrgentNoticeMailVars;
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

export function partnerNoticeMessage({ kind, vars }: Pick<PartnerNoticeInput, 'kind' | 'vars'>): { subject: string; body: string } {
  switch (kind) {
    case 'PAYOUT_POSTPONED':
      return partnerPostponedMessage(vars as PayoutPostponedMailVars);
    case 'URGENT_NOTICE':
      return urgentNoticeMessage(vars as UrgentNoticeMailVars);
    default:
      // 이 판보다 새 코드가 넣은 종류다. 엉뚱한 글을 보내지 않고 새 판의 워커에 맡긴다
      throw new Error('모르는 파트너 알림 종류다');
  }
}
