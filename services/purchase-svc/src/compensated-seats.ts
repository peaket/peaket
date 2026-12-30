// 발권하지 못해 돌려준 주문의 좌석을 다시 판다(ADR-0675). 팬 취소가 쓰는 좌석 되돌리기를 그대로 쓴다: 판매 행·1인 한도·좌석 사건, 그다음 화면의 좌석 상태.
import type { CompensatedSeatReturns } from './modules/booking/index.js';
import type { CancellationConfigs, SeatReturns } from './modules/refund/index.js';

export function compensatedSeatReturns(configs: CancellationConfigs, seats: SeatReturns): CompensatedSeatReturns {
  return {
    async returnSeats({ eventId, orderId, accountId, seatIds }) {
      const config = await configs.config(eventId);
      if (!config) throw new Error('회차 판매 설정을 읽지 못해 좌석을 돌리지 못했다');
      for (const seatId of seatIds) await seats.returnSold({ eventId, orderId, seatId, accountId, saleEndsAtMs: config.saleEndsAtMs });
    },
  };
}
