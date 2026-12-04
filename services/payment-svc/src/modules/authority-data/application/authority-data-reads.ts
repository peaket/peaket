// 수사기관 자료 원천(payment 몫)의 유스케이스: 셈·뽑기(계획 docs/review/plans/F-03-8-src-b.md §4.1, 공통 규칙 F-03-8-src-a.md §3).
// 입력은 받는 층이 도메인 검사로 이미 맞춘 값이다. 저장소는 호출마다 한 번(한 읽기 트랜잭션)만 부른다.
import {
  AUTHORITY_PAGE_SIZE,
  type AuthorityPaymentStore,
  type AuthorityReadOptions,
  encodePaymentCursor,
  type PaymentKey,
  type PaymentRecord,
  type PaymentScope,
} from '../domain/authority-data.js';

export interface PaymentPage {
  readonly rows: readonly PaymentRecord[];
  /** 다음 쪽 커서. 마지막 쪽이면 빈 글 */
  readonly nextCursor: string;
}

export class AuthorityDataReads {
  constructor(private readonly store: AuthorityPaymentStore) {}

  count(scope: PaymentScope, o: AuthorityReadOptions): Promise<number> {
    return this.store.countPayments(scope, o);
  }

  /**
   * 한 쪽(최대 1,000행). 한 행 더 읽어(limit 1001) 다음 쪽이 있는지 안다.
   * 주문 ID 상한(1,000)과 주문마다 결제 하나라 지금은 늘 한 쪽이지만, 규칙은 다른 자료 주인과 같게 둔다(시험 리뷰 TR-01)
   */
  async extract(scope: PaymentScope, cursor: PaymentKey | undefined, o: AuthorityReadOptions): Promise<PaymentPage> {
    const read = await this.store.paymentsAfter(scope, cursor, AUTHORITY_PAGE_SIZE + 1, o);
    if (read.length <= AUTHORITY_PAGE_SIZE) return { rows: read, nextCursor: '' };
    const rows = read.slice(0, AUTHORITY_PAGE_SIZE);
    const last = rows[rows.length - 1]!;
    return { rows, nextCursor: encodePaymentCursor({ orderId: last.orderId }) };
  }
}
