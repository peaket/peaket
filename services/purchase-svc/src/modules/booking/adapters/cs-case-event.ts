// CS 처리함 건에 그 주문의 회차를 싣는다(ADR-0726). 건을 여는 행은 주문 ID만 가져 여기서 한 번 더 읽는다.
// 읽지 못하면 회차 없이 보낸다: 건을 여는 일이 회차 집계보다 먼저다. 건은 한 바퀴에 많아야 100개씩이고 주문의 기본 키로 읽는다.
import type { Database } from '@peaket/platform';
import { sql } from 'drizzle-orm';

/** 주문의 회차. 없는 주문이거나 읽지 못하면 undefined */
export type EventOfOrder = (orderId: string) => Promise<string | undefined>;

export function eventOfOrder(database: Pick<Database, 'db'>, onError: (err: unknown) => void = () => undefined): EventOfOrder {
  return async (orderId) => {
    try {
      const { rows } = await database.db.execute(sql`select event_id::text as event_id from purchase_order where id = ${orderId}::uuid`);
      return (rows[0] as { event_id: string } | undefined)?.event_id;
    } catch (err) {
      onError(err);
      return undefined;
    }
  };
}

/** 건 요청 본문의 회차 칸. 모르면 칸을 싣지 않는다 */
export async function caseEventField(eventOf: EventOfOrder | undefined, orderId: string): Promise<{ eventId?: string }> {
  const eventId = await eventOf?.(orderId);
  return eventId === undefined ? {} : { eventId };
}
