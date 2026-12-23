// 회차 상태 쓰기(core 회차 상태 반영, docs/features/transfer-refund.md §5 'core 반영의 구현에서 정한 것', BUILD_ORDER GAT-110).
// 운영 역할(core_ops) 연결로 쓴다: 테넌트와 관계없는 내부 경로이고(0012 event_ops 정책), event.status 고치기 권한은 0029가 더한다.
// 한 트랜잭션 안에서 회차 행을 FOR UPDATE로 잠그고 읽은 뒤 쓴다. 같은 트랜잭션에서 검색 동기화를 부르는 것은 유스케이스(withSearchSync)다.
import type { Database, DbTransaction } from '@peaket/platform';
import { sql } from 'drizzle-orm';
import { saleEndsAt } from '../../domain/production.js';
import type { CoreEventStatus, EventStatusStore, EventStatusWrite, LockedEventStatus } from '../../domain/event-cancellation-status.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class DrizzleEventStatusStore implements EventStatusStore<DbTransaction> {
  constructor(private readonly db: Pick<Database, 'transaction'>) {}

  transaction<T>(work: (tx: DbTransaction) => Promise<T>): Promise<T> {
    return this.db.transaction(work);
  }

  async lock(tx: DbTransaction, eventId: string): Promise<LockedEventStatus | undefined> {
    if (!UUID.test(eventId)) return undefined;
    const r = await tx.execute(sql`
      select production_id::text as production_id, promoter_id::text as promoter_id, status, starts_at, ends_at, entry_opens_at
        from event where id = ${eventId}::uuid for update`);
    const row = r.rows[0] as { production_id: string; promoter_id: string; status: CoreEventStatus; starts_at: Date | string; ends_at: Date | string; entry_opens_at: Date | string | null } | undefined;
    if (!row) return undefined;
    return {
      productionId: row.production_id,
      promoterId: row.promoter_id,
      status: row.status,
      startsAt: new Date(row.starts_at),
      endsAt: new Date(row.ends_at),
      ...(row.entry_opens_at !== null ? { entryOpensAt: new Date(row.entry_opens_at) } : {}),
    };
  }

  // 취소는 상태만 바꾼다. 연기는 시작·종료 시각을 받은 값으로 쓰고(없으면 null), 입장 시작 시각만 새 값이 없으면 기존 값을 지킨다.
  // 두 경우 모두 version을 올려 낙관적 잠금이 낡은 읽기를 알아채게 한다.
  async write(tx: DbTransaction, eventId: string, next: EventStatusWrite): Promise<void> {
    if (next.status === 'CANCELLED') {
      await tx.execute(sql`update event set status = 'CANCELLED', version = version + 1 where id = ${eventId}::uuid`);
      return;
    }
    // 판은 판매 설정 사본의 rev보다도 커야 한다: 대기열 Redis는 rev가 커질 때만 새 값을 받는다(QueueSaleConfigStore)
    const r = await tx.execute(sql`
      update event
         set status = 'POSTPONED',
             starts_at = ${next.startsAt ?? null}::timestamptz,
             ends_at = ${next.endsAt ?? null}::timestamptz,
             entry_opens_at = coalesce(${next.entryOpensAt ?? null}::timestamptz, entry_opens_at),
             version = greatest(version, coalesce((select c.rev from event_sale_config c where c.event_id = event.id), 0)) + 1
       where id = ${eventId}::uuid
      returning version, starts_at, ends_at, entry_opens_at`);
    const row = r.rows[0] as { version: number; starts_at: Date | string; ends_at: Date | string; entry_opens_at: Date | string | null };
    const startsAt = new Date(row.starts_at);
    // 사본의 시각도 같은 트랜잭션에서 옮긴다. 옛 끝 시각이 남으면 그 날짜로 입장 기록이 마감되고 정산이 시작된다.
    // 사본이 없으면(판매 승인 전) 아무것도 바뀌지 않는다
    const times = {
      rev: Number(row.version),
      startsAtMs: startsAt.getTime(),
      endsAtMs: new Date(row.ends_at).getTime(),
      saleEndsAtMs: saleEndsAt({ startsAt }).getTime(),
      entryOpensAtMs: row.entry_opens_at === null ? null : new Date(row.entry_opens_at).getTime(),
    };
    await tx.execute(sql`
      update event_sale_config set rev = ${times.rev}, payload = payload || ${JSON.stringify(times)}::jsonb, updated_at = now()
       where event_id = ${eventId}::uuid`);
  }
}
