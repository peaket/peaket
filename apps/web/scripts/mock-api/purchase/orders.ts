// 주문과 결제 규칙(ADR-0228~0230). HTTP도 MSW도 모른다
import { randomUUID } from 'node:crypto';
import { reject } from '../shared/rejection.ts';
import type { Hold } from './holds.ts';

/** 실제와 같이 결제 시도는 세 번까지다(P-T25) */
const MAX_ATTEMPTS = 3;

type Order = { orderId: string; amount: number; status: 'CREATED'; items: Hold['seats'] };
type OrderRecord = { order: Order; holdId: string; eventId: string; fingerprint: string; attemptIds: string[]; accepted?: { at: number; pg: string; polls: number } };
export type Payment = { pg?: string; amount?: number; attemptId?: string };
export type PurchasedOrder = { orderId: string; eventId: string; at: number; seats: Hold['seats'] };

export function createOrders({ now }: { now: () => number }) {
  /** 멱등 키 → 주문 */
  const byKey = new Map<string, OrderRecord>();
  /** 멱등 키 → 처음 요청의 본문과 결제 시도 */
  const attemptsByKey = new Map<string, { fingerprint: string; attemptId: string }>();
  const records = () => [...byKey.values()];
  const recordOf = (orderId: string) => records().find((record) => record.order.orderId === orderId) ?? reject('not-found');

  return {
    recordOf,
    orderIdOfHold: (holdId: string) => records().find((record) => record.holdId === holdId)?.order.orderId,
    /** 같은 키의 주문. 본문이 다르면 거절한다 */
    replay(key: string, fingerprint: string): Order | undefined {
      const seen = byKey.get(key);
      if (seen && seen.fingerprint !== fingerprint) reject('idempotency-key-reused');
      return seen?.order;
    },
    create({ key, fingerprint, hold, eventId }: { key: string; fingerprint: string; hold: Hold; eventId: string }): Order {
      const order: Order = { orderId: randomUUID(), amount: hold.totalAmount, status: 'CREATED', items: hold.seats };
      byKey.set(key, { order, holdId: hold.holdId, eventId, fingerprint, attemptIds: [] });
      return order;
    },

    /** 결제 시도. 같은 키·같은 본문은 같은 시도를 다시 준다 */
    startAttempt(orderId: string, key: string, fingerprint: string): string {
      const record = recordOf(orderId);
      const seen = attemptsByKey.get(key);
      if (seen) return seen.fingerprint === fingerprint ? seen.attemptId : reject('idempotency-key-reused');
      if (record.attemptIds.length >= MAX_ATTEMPTS) reject('payment-attempts-exceeded');
      const attemptId = randomUUID();
      record.attemptIds.push(attemptId);
      attemptsByKey.set(key, { fingerprint, attemptId });
      return attemptId;
    },

    /** 접수할 수 있는지 본다. 시도를 밝히면 지금 시도와 같아야 하고, 밝히지 않으면 시도가 하나뿐일 때만 받는다 */
    assertAcceptable(orderId: string, payment: Payment) {
      const { order, accepted, attemptIds } = recordOf(orderId);
      if (accepted) reject('payment-already-accepted');
      const attemptMatches = payment.attemptId === undefined ? attemptIds.length <= 1 : attemptIds.length === 0 || payment.attemptId === attemptIds.at(-1);
      if (!attemptMatches) reject('payment-attempt-mismatch');
      if (payment.pg !== 'PORTONE' && payment.amount !== order.amount) reject('invalid-request');
    },
    accept(orderId: string, payment: Payment) {
      recordOf(orderId).accepted = { at: now(), pg: payment.pg ?? 'TOSS', polls: 0 };
    },

    /** 결제 결과. 첫 조회는 확인 중, 다음 조회부터 확정이다 */
    paymentStatus(orderId: string) {
      const { accepted } = recordOf(orderId);
      if (!accepted) return reject('payment-not-accepted');
      accepted.polls += 1;
      return { status: accepted.polls > 1 ? 'CONFIRMED' : 'ACCEPTED', pg: accepted.pg };
    },

    purchased: (): PurchasedOrder[] => records().flatMap(({ order, eventId, accepted }) => (accepted ? [{ orderId: order.orderId, eventId, at: accepted.at, seats: order.items }] : [])),
  };
}
