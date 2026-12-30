// 판매 행(seat_sale)이 바뀐 좌석의 사건(trade.seats SeatEvent PENDING·SOLD·AVAILABLE·RETURNED)을 Outbox 행으로 만든다
// (docs/features/seat-hold.md §6 '판매 사건', docs/streaming.md §4.2, ADR-0645).
// 쓰는 곳은 셋이다: 주문 상태와 함께 바뀌는 판매는 주문 전이 함수(DrizzleOrderStore.transition), 취소로 돌아온 좌석은 DrizzleSeatSales.returnSold,
// 매표소 판매는 DrizzleWalkupSaleStore(판매 경로·번호·가격을 더 싣는다, ADR-0670). 셋 다 판매 행을 바꾼 그 트랜잭션의 마지막 문장으로 넣는다(같은 좌석을 바꾸는 뒤 트랜잭션의 사건이 늘 뒤에 나간다, ADR-0116 결정 3).
import { type Clock, type DbTransaction, type OutboxMessage, uuidv7, writeOutbox } from '@peaket/platform';
import type { TradeEventCodec } from '../domain/ports.js';
import { SEAT_TOPIC, type SeatSaleChange, type SeatSaleEventMessage } from '../domain/seat-event.js';

export class OutboxSeatSaleEvents {
  constructor(private readonly o: { readonly clock: Clock; readonly codec: TradeEventCodec }) {}

  /**
   * 좌석마다 사건 하나. eventKey는 UUIDv7이다: 사건은 트랜잭션에 한 번만 쓰이고 다시 보내기는 저장한 바이트를 그대로 보내므로 같은 사건의 키는 늘 같다.
   * 같은 주문의 같은 좌석이 SOLD → PENDING → SOLD로 되풀이될 수 있어(입금 오류 되돌림) 업무 키로 만들면 서로 다른 사건이 겹친다
   * @throws AvroEncodeError 계약을 채우지 못함(그 업무 트랜잭션을 실패시킨다, ADR-0150 결정 5)
   */
  messages(change: SeatSaleChange): OutboxMessage[] {
    const occurredAt = new Date(change.occurredAtMs).toISOString();
    return change.seats.map((seat) => {
      const message: SeatSaleEventMessage = {
        eventId: change.eventId,
        seatId: seat.seatId,
        tierId: seat.tierId,
        sectionId: seat.sectionId,
        type: change.type,
        occurredAt,
        eventKey: uuidv7(this.o.clock),
        ...(seat.walkup ? { saleChannel: 'WALKUP', ...seat.walkup } : {}),
      };
      return { topic: SEAT_TOPIC, key: change.eventId, payload: this.o.codec.encode(SEAT_TOPIC, message) };
    });
  }

  /** 지금 시각의 사건을 부르는 쪽 트랜잭션에 쓴다. 트랜잭션의 마지막 문장으로 부른다 */
  async publish(tx: DbTransaction, change: Omit<SeatSaleChange, 'occurredAtMs'>): Promise<void> {
    const { clock } = this.o;
    await writeOutbox(tx, clock, this.messages({ ...change, occurredAtMs: clock.now() }));
  }
}
