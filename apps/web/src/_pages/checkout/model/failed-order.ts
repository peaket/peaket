// 결제가 실패한 홀드로 다시 주문할 때(소유자 결정 2026-12-25 마3, docs/features/payment.md §2 '같은 홀드의 두 주문').
// 홀드 하나에는 주문이 하나뿐이라 남은 좌석으로 다시 주문하면 409 hold-already-ordered다. 그 주문이 이미 끝났으면(실패·만료·보상)
// 이어 갈 수 없다. 남은 홀드를 풀고 좌석을 다시 고르게 한다. 풀지 않으면 좌석 화면이 같은 홀드를 이어 써 또 409가 난다.
import { FAN_OPERATIONS as OPERATIONS, type ApiResponse, type Operation } from '@peaket/api-client';
import type { PurchaseSigner } from '@peaket/api-client/purchase';

interface Sender {
  send<T = unknown>(op: Operation, o: { params: Record<string, string>; purchase?: PurchaseSigner }): Promise<ApiResponse<T>>;
}

/** 더 결제할 수 없는 주문 상태. 나머지(CREATED·ACCEPTED…)는 그 주문을 잇는다 */
const DEAD_ORDERS: ReadonlySet<string> = new Set(['FAILED', 'EXPIRED', 'COMPENSATED']);

/** `resume`이면 그 주문을 잇고, `reselect`면 홀드를 풀었으니 좌석을 다시 고르게 한다. 주문을 읽지 못하면 전처럼 잇는다 */
export async function recoverOrderedHold(client: Sender, i: { orderId: string; holdId: string; purchase: PurchaseSigner }): Promise<'resume' | 'reselect'> {
  let status: string | undefined;
  try {
    status = (await client.send<{ status?: string }>(OPERATIONS.getOrder as Operation, { params: { orderId: i.orderId } })).data.status;
  } catch {
    return 'resume';
  }
  if (status === undefined || !DEAD_ORDERS.has(status)) return 'resume';
  // 이미 풀린 홀드(404)나 일시 실패여도 다시 고르게 한다. 남은 홀드는 시간이 지나면 풀린다
  await client.send(OPERATIONS.deleteHold as Operation, { params: { holdId: i.holdId }, purchase: i.purchase }).catch(() => undefined);
  return 'reselect';
}
