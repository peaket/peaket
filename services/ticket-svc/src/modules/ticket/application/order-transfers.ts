// 회차 취소·연기 알림의 양도 상황 읽기(ticket.proto GetOrderTransfers, ADR-0680).
import { TicketInputError } from '../domain/ticket.js';
import { ORDER_TRANSFERS_SEAT_MAX, type EventChange, type OrderTransferReads, type OrderTransfers } from '../domain/order-transfers.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export class GetOrderTransfers {
  constructor(private readonly reads: OrderTransferReads) {}

  /** @throws TicketInputError 주문·좌석 ID의 모양이나 좌석 수가 틀리거나 무엇이 바뀌었는지 없다 */
  async run(q: { orderId: string; seatIds: readonly string[]; change: EventChange | undefined }): Promise<OrderTransfers> {
    if (!UUID.test(q.orderId) || !q.seatIds.every((id) => UUID.test(id))) throw new TicketInputError('주문 ID와 좌석 ID는 소문자 UUID여야 한다');
    if (q.seatIds.length === 0 || q.seatIds.length > ORDER_TRANSFERS_SEAT_MAX) throw new TicketInputError(`좌석은 1~${ORDER_TRANSFERS_SEAT_MAX}개다`);
    if (q.change === undefined) throw new TicketInputError('취소인지 연기인지 있어야 한다');
    return this.reads.read({ orderId: q.orderId, seatIds: q.seatIds, change: q.change });
  }
}
