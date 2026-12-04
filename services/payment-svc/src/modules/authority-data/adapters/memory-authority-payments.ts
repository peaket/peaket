// 수사기관 자료 원천(payment 몫) 저장소 포트의 메모리 구현. 시험과 ops-svc 짝 시험(-ops)이 쓴다.
// DB 구현(adapters/db/drizzle-authority-payments.ts)과 같은 답을 내야 한다(짝 시험 test/authority-store-contract.ts).
// 씨앗에는 금지 값(가상계좌 번호·BIN·결제 키) 자체를 두지 않고 표시(참거짓)만 둔다(계획 §4.1).
import {
  type AuthorityPaymentStore,
  comparePaymentKeys,
  inPaymentScope,
  type PaymentKey,
  paymentMethodOf,
  type PaymentRecord,
  type PaymentScope,
} from '../domain/authority-data.js';

export interface MemoryAuthorityPayment {
  readonly id: string;
  readonly orderId: string;
  readonly amount: number;
  readonly status: string;
  readonly approvedAt: Date | null;
  /** 가상계좌 번호나 입금 기한이 있다 */
  readonly hasVirtualAccount: boolean;
  /** 카드 등록 표시(payment_method_ref)가 있다 */
  readonly hasCardRef: boolean;
}

export class MemoryAuthorityPayments implements AuthorityPaymentStore {
  readonly #payments: readonly PaymentRecord[];

  constructor(seed: readonly MemoryAuthorityPayment[]) {
    this.#payments = seed.map((p) => ({
      orderId: p.orderId,
      method: paymentMethodOf(p),
      amount: p.amount,
      status: p.status,
      approvedAtUs: p.approvedAt === null ? null : p.approvedAt.getTime() * 1000,
    }));
  }

  async countPayments(scope: PaymentScope): Promise<number> {
    return this.#payments.filter((p) => inPaymentScope(p, scope)).length;
  }

  async paymentsAfter(scope: PaymentScope, after: PaymentKey | undefined, limit: number): Promise<PaymentRecord[]> {
    return this.#payments
      .filter((p) => inPaymentScope(p, scope) && (after === undefined || comparePaymentKeys(p, after) > 0))
      .sort(comparePaymentKeys)
      .slice(0, limit);
  }
}
