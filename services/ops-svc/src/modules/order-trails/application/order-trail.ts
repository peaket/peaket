// 주문 하나가 겪은 일(SCR-031 ③, ADR-0679). 원천은 purchase-svc의 주문 상태 이력·홀드 원장이고 여기서는 읽기만 한다.
import type { GetOpsOrderTrailResponse } from '@peaket/contracts/openapi/ops';
import type { z } from 'zod';

export type OrderTrail = z.output<typeof GetOpsOrderTrailResponse>;

export interface OrderTrails {
  /** 예매번호나 주문 ID로 찾는다. 없으면 undefined, 읽지 못하면 던진다 */
  find(ref: string): Promise<OrderTrail | undefined>;
}
