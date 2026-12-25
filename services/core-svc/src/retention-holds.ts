// 굿즈 주문·소명의 보전 표시(retention.record_hold, ADR-0586). 표시를 보고 지우지 않는 쪽은 withdrawal-retention.ts다.
// shop·support 두 모듈의 표를 함께 보므로 모듈 밖 조립에 둔다. 수령인·본문의 값은 읽지 않고 있는지만 본다.
import { type Clock, type Database, type DbTransaction, type RetentionHoldReason, type RetentionHolds, type RetentionTarget, type RetentionTargetState } from '@peaket/platform';
import { type SQL, sql } from 'drizzle-orm';

export const RETENTION_TARGET_KINDS = ['MERCH_ORDER', 'APPEAL'] as const;
type RetentionTargetKind = (typeof RETENTION_TARGET_KINDS)[number];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOT_FOUND: RetentionTarget = { state: 'NOT_FOUND', targetId: null, hold: null };

/** 대상마다 원래 표, 표시 칸, 원래 자리에 남았는지, 옮긴 표에 있는지 */
const TARGETS: Record<RetentionTargetKind, { table: SQL; column: SQL; present: SQL; separated: SQL; number: SQL | null }> = {
  MERCH_ORDER: {
    table: sql`merch_order`,
    column: sql`merch_order_id`,
    present: sql`(o.recipient_name is not null or o.recipient_phone is not null or o.delivery_address is not null)`,
    separated: sql`exists (select 1 from retention.merch_order_recipient k where k.order_id = o.id)`,
    number: sql`o.order_number`,
  },
  APPEAL: { table: sql`appeal`, column: sql`appeal_id`, present: sql`o.body <> ''`, separated: sql`exists (select 1 from retention.appeal_body k where k.appeal_id = o.id)`, number: null },
};

export class DrizzleRecordHolds implements RetentionHolds<RetentionTargetKind> {
  constructor(
    private readonly database: Database,
    private readonly clock: Clock,
  ) {}

  async find(kind: RetentionTargetKind, ref: string): Promise<RetentionTarget> {
    const { number } = TARGETS[kind];
    if (UUID.test(ref)) return this.#read(this.database.db as unknown as DbTransaction, kind, sql`o.id = ${ref}::uuid`);
    return number ? this.#read(this.database.db as unknown as DbTransaction, kind, sql`${number} = ${ref}`) : NOT_FOUND;
  }

  set(kind: RetentionTargetKind, targetId: string, hold: RetentionHoldReason | null): Promise<RetentionTarget> {
    const t = TARGETS[kind];
    return this.database.transaction(async (tx) => {
      // 지우는 일도 원래 행을 잠그고 표시를 다시 본다. 먼저 잠근 쪽이 끝난 뒤에 본다
      await tx.execute(sql`select 1 from ${t.table} o where o.id = ${targetId}::uuid for update of o`);
      const now = await this.#read(tx, kind, sql`o.id = ${targetId}::uuid`);
      if (hold === null) await tx.execute(sql`delete from retention.record_hold where ${t.column} = ${targetId}::uuid`);
      else {
        if (now.state === 'NOT_FOUND' || now.state === 'ERASED') return now;
        await tx.execute(sql`
          insert into retention.record_hold (${t.column}, reason, held_at) values (${targetId}::uuid, ${hold}, ${new Date(this.clock.now()).toISOString()}::timestamptz)
          on conflict (${t.column}) do update set reason = excluded.reason`);
      }
      return { ...now, hold };
    });
  }

  async #read(tx: Pick<DbTransaction, 'execute'>, kind: RetentionTargetKind, where: SQL): Promise<RetentionTarget> {
    const t = TARGETS[kind];
    const { rows } = (await tx.execute(sql`
      select o.id::text as id, case when ${t.present} then 'PRESENT' when ${t.separated} then 'SEPARATED' else 'ERASED' end as state,
        (select h.reason from retention.record_hold h where h.${t.column} = o.id) as hold
      from ${t.table} o where ${where} limit 1`)) as unknown as { rows: { id: string; state: RetentionTargetState; hold: RetentionHoldReason | null }[] };
    return rows[0] ? { state: rows[0].state, targetId: rows[0].id, hold: rows[0].hold } : NOT_FOUND;
  }
}
