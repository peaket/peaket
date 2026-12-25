import type { OrderDetail, ShopOrderDetail } from '@peaket/api-client/model';
import { isUnauthorizedError } from '../../shared/api/refresh.ts';

export type OrderFound = { kind: 'ticket'; detail: OrderDetail } | { kind: 'goods'; detail: ShopOrderDetail } | { kind: 'notfound' } | { kind: 'forbidden' };

const statusOf = (e: unknown): number => {
  const status = (e as { status?: unknown } | null)?.status;
  return typeof status === 'number' ? status : 0;
};

/**
 * 티켓 주문과 굿즈 주문 두 경로의 답을 하나로 모은다. 차례:
 * ① 하나라도 200이면 그 주문(티켓 먼저) ② 401이면 던진다(로그인) ③ 둘 다 404면 없는 주문(계약상 남의 주문도 같은 404)
 * ④ 403이면 권한 없음(계약 밖이지만 게이트웨이가 낼 수 있다) ⑤ 그 밖(5xx·연결 실패)은 그 오류를 던진다
 */
export function orderFoundOf(ticket: PromiseSettledResult<OrderDetail>, goods: PromiseSettledResult<ShopOrderDetail>): OrderFound {
  if (ticket.status === 'fulfilled') return { kind: 'ticket', detail: ticket.value };
  if (goods.status === 'fulfilled') return { kind: 'goods', detail: goods.value };
  const failures: unknown[] = [ticket.reason, goods.reason];
  const signedOut = failures.find(isUnauthorizedError);
  if (signedOut) throw signedOut;
  if (failures.every((e) => statusOf(e) === 404)) return { kind: 'notfound' };
  if (failures.some((e) => statusOf(e) === 403)) return { kind: 'forbidden' };
  throw failures.find((e) => statusOf(e) !== 404);
}
