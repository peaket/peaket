// 여러 흐름이 함께 쓰는 예매: 팬 하나가 줄을 서서 고른 좌석을 사고 발권까지 기다린다. 거절된 답을 견주기 쉬운 글자로 바꾸는 함수도 둔다.
import { payForHold, startPurchase, waitForTickets } from './purchase.mjs';

/**
 * @param {{ simulator: ReturnType<typeof import('./payment.mjs').simulatorOf>, fan: any, event: any, seats: readonly { seatId: string }[] }} o
 * @returns {Promise<{ fan: any, paid: { orderId: string, bookingNumber: string, amount: number, status: string }, tickets: any[] }>}
 */
export async function buySeats({ simulator, fan, event, seats }) {
  const session = await startPurchase(fan, event.eventId);
  const hold = await session.hold(seats.map((s) => s.seatId));
  const paid = await payForHold({ session, simulator, holdId: hold.holdId });
  const tickets = await waitForTickets(fan, event.eventId, seats.length);
  await session.leave();
  return { fan, paid, tickets };
}

/** 답을 '409/event-cancelled'처럼 적는다. 성공이면 상태만 적는다 */
export function answerOf({ status, body }) {
  const type = typeof body?.type === 'string' ? body.type.split('/').pop() : undefined;
  return status < 300 || type === undefined ? String(status) : `${status}/${type}`;
}

export const sumOf = (numbers) => numbers.reduce((a, b) => a + b, 0);
export const won = (n) => `${n.toLocaleString('ko-KR')}원`;
