// CS가 판단하는 굿즈 반품(ADR-0628, POL-016 §1.4). 반품의 상태는 core-svc가 갖고, ops-svc는 그때 읽고 판단만 보낸다.
import { addBusinessDays, type BusinessCalendar, kstDateOf } from './business-calendar.js';
import { type CsCase, INQUIRY_LINKED_KINDS } from './cs-case.js';

/** core-svc shop이 보낸 건의 category. 대상(targetRef)은 주문 항목 ID다 */
export const MERCH_RETURN_CATEGORY = 'MERCH_RETURN';

/** core-svc가 굿즈 반품으로 여는 종류: 판매자의 거절, 늦은 도착 확인, 기한을 넘긴 환급(ADR-0630) */
const MERCH_RETURN_KINDS: ReadonlySet<string> = new Set(['DISPUTE', 'RETURN_DELAYED', 'COMPENSATION_PENDING']);

/** 굿즈 반품의 건인가. 문의에서 온 분쟁과 회차 취소의 배상 대기는 category가 다르다 */
export const isMerchReturnCase = (c: Pick<CsCase, 'kind' | 'category'>): boolean => c.category === MERCH_RETURN_CATEGORY && MERCH_RETURN_KINDS.has(c.kind);

/** 문의가 이어진 건인가(대상이 문의 ID). 굿즈 반품의 분쟁은 대상이 주문 항목이라 아니다 */
export const isInquiryCase = (c: Pick<CsCase, 'kind' | 'category'>): boolean => INQUIRY_LINKED_KINDS.has(c.kind) && !isMerchReturnCase(c);

export type MerchReturnDecisionValue = 'ACCEPT' | 'DENY';

export interface MerchReturnFact {
  readonly orderNumber: string;
  readonly productName: string;
  readonly quantity: number;
  readonly goodsAmount: number;
  readonly returnFee: number;
  readonly itemStatus: string;
  readonly reason: string;
  readonly ticketLinked: boolean;
  readonly requestedAtMs: number;
  readonly receivedAtMs: number | null;
  readonly refund: { readonly amount: number; readonly refundedAtMs: number; readonly waitedForAccount: boolean } | null;
  readonly rejection: { readonly reasonCode: string; readonly evidence: string } | null;
  /** 지금 할 수 있는 판단. 비었으면 이미 끝난 반품이다 */
  readonly decisions: readonly MerchReturnDecisionValue[];
}

/** 받은 날부터 이 영업일 안에 환급한다(전자상거래법 §18②) */
const REFUND_BUSINESS_DAYS = 3;
/** 지연배상금 이율 연 15%(전자상거래법 시행령 §21의3) */
const LATE_INTEREST_PERCENT = 15;
const DAYS_IN_YEAR = 365;
const DAY_MS = 86_400_000;

export interface LateRefund {
  readonly refundAmount: number;
  readonly receivedAt: string;
  readonly refundedAt: string;
  /** 환급했어야 하는 마지막 날(KST) */
  readonly dueDate: string;
  readonly lateDays: number;
  /** 지연배상금(원). 원 미만은 올린다(구매자에게 불리하지 않은 쪽, 배상금과 같다) */
  readonly interest: number;
  readonly waitedForAccount: boolean;
}

/** 끝난 환급이 기한을 며칠 넘겼는지와 지연배상금. 넘기지 않았으면 0일·0원이고, 환급이 끝나지 않았으면 null이다 */
export function lateRefundOf(f: Pick<MerchReturnFact, 'receivedAtMs' | 'refund'>, calendar: BusinessCalendar): LateRefund | null {
  if (f.receivedAtMs === null || !f.refund) return null;
  const { amount, refundedAtMs, waitedForAccount } = f.refund;
  const dueDate = kstDateOf(addBusinessDays(calendar, f.receivedAtMs, REFUND_BUSINESS_DAYS));
  const lateDays = Math.max(0, Math.round((Date.parse(kstDateOf(refundedAtMs)) - Date.parse(dueDate)) / DAY_MS));
  const interest = Math.ceil((amount * LATE_INTEREST_PERCENT * lateDays) / (100 * DAYS_IN_YEAR));
  return { refundAmount: amount, receivedAt: new Date(f.receivedAtMs).toISOString(), refundedAt: new Date(refundedAtMs).toISOString(), dueDate, lateDays, interest, waitedForAccount };
}

/** core-svc MerchReturnService. 읽지 못하면 던진다 */
export interface MerchReturnsPort {
  find(itemId: string): Promise<MerchReturnFact | undefined>;
  decide(itemId: string, decision: MerchReturnDecisionValue): Promise<'OK' | 'NOT_FOUND' | 'CONFLICT'>;
}
