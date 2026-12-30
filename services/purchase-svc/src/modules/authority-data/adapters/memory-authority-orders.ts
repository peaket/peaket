// 수사기관 자료 원천(purchase 몫) 저장소 포트의 메모리 구현. 시험과 ops-svc 짝 시험(-ops)이 쓴다.
// DB 구현(adapters/db/drizzle-authority-orders.ts)과 같은 답을 내야 한다(짝 시험 test/authority-store-contract.ts).
import {
  type AuthorityOrderStore,
  compareOrderKeys,
  inOrderScope,
  type OrderKey,
  type OrderRecord,
  type OrderScope,
} from '../domain/authority-data.js';

export interface MemoryAuthorityOrder {
  readonly id: string;
  readonly accountId: string;
  readonly bookingNo: string | null;
  readonly eventId: string;
  readonly status: string;
  readonly amount: number;
  readonly createdAt: Date;
  readonly buyerName: string | null;
  readonly buyerPhone: string | null;
}

export class MemoryAuthorityOrders implements AuthorityOrderStore {
  readonly #orders: readonly OrderRecord[];

  constructor(seed: readonly MemoryAuthorityOrder[]) {
    this.#orders = seed.map((o) => ({
      id: o.id,
      accountId: o.accountId,
      bookingNo: o.bookingNo,
      eventId: o.eventId,
      status: o.status,
      amount: o.amount,
      createdAtUs: o.createdAt.getTime() * 1000,
      buyerName: o.buyerName,
      buyerPhone: o.buyerPhone,
      retained: false,
    }));
  }

  async accountsByBookingNo(bookingNos: readonly string[]): Promise<ReadonlyMap<string, string>> {
    const wanted = new Set(bookingNos);
    const found = new Map<string, string>();
    for (const o of this.#orders) if (o.bookingNo !== null && wanted.has(o.bookingNo)) found.set(o.bookingNo, o.accountId);
    return found;
  }

  async countOrders(scope: OrderScope): Promise<number> {
    return this.#orders.filter((o) => inOrderScope(o, scope)).length;
  }

  async ordersAfter(scope: OrderScope, after: OrderKey | undefined, limit: number): Promise<OrderRecord[]> {
    return this.#orders
      .filter((o) => inOrderScope(o, scope) && (after === undefined || compareOrderKeys(o, after) > 0))
      .sort(compareOrderKeys)
      .slice(0, limit);
  }
}
