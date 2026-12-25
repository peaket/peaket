// 주문의 보전 표시(retention.order_hold, ADR-0586). 표시를 보고 지우지 않는 쪽은 drizzle-order-buyer-retention.ts다.
// 이름·연락처의 값은 읽지 않고 있는지만 본다. 옮긴 표에서는 주문 ID만 읽는다(db/roles.sql).
import { type Clock, type Database, type DbTransaction } from '@peaket/platform';
import { type SQL, sql } from 'drizzle-orm';
import type { RetentionHoldReason, RetentionHolds, RetentionTarget, RetentionTargetKind, RetentionTargetState } from '../../domain/retention-hold.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOT_FOUND: RetentionTarget = { state: 'NOT_FOUND', targetId: null, hold: null };

export class DrizzleRetentionHolds implements RetentionHolds {
  constructor(
    private readonly database: Database,
    private readonly clock: Clock,
  ) {}

  find(_kind: RetentionTargetKind, ref: string): Promise<RetentionTarget> {
    return this.#read(this.database.db as unknown as DbTransaction, UUID.test(ref) ? sql`o.id = ${ref}::uuid` : sql`o.booking_no = ${ref}`);
  }

  set(_kind: RetentionTargetKind, targetId: string, hold: RetentionHoldReason | null): Promise<RetentionTarget> {
    return this.database.transaction(async (tx) => {
      // 지우는 일(order-buyer-retention)도 주문 행을 잠그고 표시를 다시 본다. 먼저 잠근 쪽이 끝난 뒤에 본다
      await tx.execute(sql`select 1 from purchase_order o where o.id = ${targetId}::uuid for update of o`);
      const now = await this.#read(tx, sql`o.id = ${targetId}::uuid`);
      if (hold === null) await tx.execute(sql`delete from retention.order_hold where order_id = ${targetId}::uuid`);
      else {
        if (now.state === 'NOT_FOUND' || now.state === 'ERASED') return now;
        await tx.execute(sql`
          insert into retention.order_hold (order_id, reason, held_at) values (${targetId}::uuid, ${hold}, ${new Date(this.clock.now()).toISOString()}::timestamptz)
          on conflict (order_id) do update set reason = excluded.reason`);
      }
      return { ...now, hold };
    });
  }

  async #read(tx: Pick<DbTransaction, 'execute'>, where: SQL): Promise<RetentionTarget> {
    const { rows } = (await tx.execute(sql`
      select o.id::text as id,
        case when o.buyer_name is not null or o.buyer_phone is not null then 'PRESENT'
             when exists (select 1 from retention.order_buyer r where r.order_id = o.id) then 'SEPARATED' else 'ERASED' end as state,
        (select h.reason from retention.order_hold h where h.order_id = o.id) as hold
      from purchase_order o where ${where} limit 1`)) as unknown as { rows: { id: string; state: RetentionTargetState; hold: RetentionHoldReason | null }[] };
    return rows[0] ? { state: rows[0].state, targetId: rows[0].id, hold: rows[0].hold } : NOT_FOUND;
  }
}
