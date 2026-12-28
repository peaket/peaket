// CS가 판단하는 굿즈 반품(ADR-0628, POL-016 §1.4). 반품의 상태는 core-svc가 갖고, ops-svc는 그때 읽고 판단만 보낸다.
import { type CsCase, INQUIRY_LINKED_KINDS } from './cs-case.js';

/** core-svc shop이 보낸 건의 category. 대상(targetRef)은 주문 항목 ID다 */
export const MERCH_RETURN_CATEGORY = 'MERCH_RETURN';

/** 판매자가 거절한 반품(DISPUTE)이거나 도착 확인이 늦은 반품(RETURN_DELAYED)인가. 문의에서 온 분쟁은 category가 다르다 */
export const isMerchReturnCase = (c: Pick<CsCase, 'kind' | 'category'>): boolean => c.category === MERCH_RETURN_CATEGORY && (c.kind === 'DISPUTE' || c.kind === 'RETURN_DELAYED');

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
  readonly rejection: { readonly reasonCode: string; readonly evidence: string } | null;
  /** 지금 할 수 있는 판단. 비었으면 이미 끝난 반품이다 */
  readonly decisions: readonly MerchReturnDecisionValue[];
}

/** core-svc MerchReturnService. 읽지 못하면 던진다 */
export interface MerchReturnsPort {
  find(itemId: string): Promise<MerchReturnFact | undefined>;
  decide(itemId: string, decision: MerchReturnDecisionValue): Promise<'OK' | 'NOT_FOUND' | 'CONFLICT'>;
}
