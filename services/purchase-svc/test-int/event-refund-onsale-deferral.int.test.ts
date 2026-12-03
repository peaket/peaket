// R-T53 ⑩ 일괄 환불 온세일 미룸 칸을 실제 PostgreSQL로 본다(GAT-120 잔여, ADR-0404, purchase 0047).
// event_cancellation_request.onsale_deferred_since·onsale_deferred_until을 Drizzle 저장소가 쓰고 읽어야
// (가) 다시 띄운 파드가 미룸 끝 전에는 일정을 다시 읽지도 보내지도 않고, (나) 진행률 쓰기(updateLocked)가 미룸을 지우지 않으며,
// (다) 미룸 끝에 보낸 뒤 두 칸을 지운다. 두 칸은 함께 있거나 함께 빈다(CHECK).
// 경계 가짜: 결제사 취소기(REFUNDED만 답함)와 core-svc 온세일 일정 원천. 기준 트리: 0047 칸·markOnsaleDeferral·onsaleCalendar가 없어 실패한다.
import { randomUUID } from 'node:crypto';
import { createDatabase, fakeClock, type Database } from '@peaket/platform';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { migratePurchase } from '../scripts/migrate.mjs';
import { CachedOnsaleCalendar, DrizzleEventOpenOrders, DrizzleEventRefundStore, DrizzleEventRefundTargets, EventRefundService } from '../src/modules/refund/index.js';
import type { OnsaleOpensSource } from '../src/modules/refund/domain/event-refund-ports.js';
import type { OnsaleOpen } from '../src/modules/refund/domain/onsale-deferral.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const T = Date.parse('2026-12-05T11:00:00.000Z');
const DAY = 86_400_000;
const MIN = 60_000;

let pgc: PostgresContainer | undefined;
let db: Database;
const configs = { config: async () => ({ saleEndsAtMs: T + 7 * DAY, entryOpensAtMs: T + 6 * DAY }) };

beforeAll(async () => {
  pgc = await startPostgres();
  await migratePurchase(pgc.url);
  db = createDatabase({ url: pgc.url, profile: 'general', max: 4, applicationName: 'event-refund-onsale-deferral-it' });
}, 180_000);

afterAll(async () => {
  await db?.close();
  pgc?.stop();
});

beforeEach(async () => {
  await db.pool.query('truncate compensation, event_refund_attempt, event_refund_item, event_cancellation_request, event_refund_hold, order_cancellation, order_item, order_event, purchase_order, payment_attempt cascade');
});

class FakeOnsaleOpens implements OnsaleOpensSource {
  opens: OnsaleOpen[] = [];
  reads = 0;
  async opensBetween(fromMs: number, untilMs: number): Promise<readonly OnsaleOpen[]> {
    this.reads += 1;
    return this.opens.filter((o) => o.opensAtMs >= fromMs && o.opensAtMs < untilMs);
  }
}

const inTx = async (statements: readonly [string, unknown[]][]): Promise<void> => {
  const client = await db.pool.connect();
  try {
    await client.query('begin');
    for (const [text, values] of statements) await client.query(text, values);
    await client.query('commit');
  } catch (err) {
    await client.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
};

/** 결제가 끝난(CONFIRMED) 52,000원 표 하나인 주문 */
const confirmedOrder = async (eventId: string): Promise<string> => {
  const orderId = randomUUID();
  await inTx([
    [
      `insert into purchase_order (id, account_id, event_id, status, amount, event_seq, idempotency_key, consent_version, seat_assignment, created_at, hold_id, purchase_session_id)
       values ($1, $2, $3, 'CONFIRMED', 52000, 1, $4, 'v1', 'PICK', $5, $6, $7)`,
      [orderId, randomUUID(), eventId, `idem-${orderId}`, new Date(T - 12 * DAY), randomUUID(), randomUUID()],
    ],
    ["insert into order_event (order_id, seq, from_status, to_status, cause, actor, occurred_at) values ($1, 1, null, 'CONFIRMED', 'T1', 'test', $2)", [orderId, new Date(T - 12 * DAY)]],
    ["insert into order_item (order_id, line_no, seat_id, tier, section_id, unit_price, ticket_id) values ($1, 1, $2, 'R', 'A', 52000, $3)", [orderId, randomUUID(), randomUUID()]],
    ["insert into payment_attempt (id, order_id, pg, status, created_at) values ($1, $2, 'TOSS', 'ACCEPTED', $3)", [randomUUID(), orderId, new Date(T - 12 * DAY)]],
  ]);
  return orderId;
};

/** 파드 하나(다시 띄우면 새로 만든다). 시계는 같은 값을 본다 */
const pod = (source: FakeOnsaleOpens, clock: { now: number }, calls: string[]) => {
  const store = new DrizzleEventRefundStore(db, fakeClock({ now: clock.now }));
  return new EventRefundService({
    store,
    targets: new DrizzleEventRefundTargets(db, configs),
    canceller: {
      cancel: async (t) => {
        calls.push(t.ticketId);
        return { status: 'REFUNDED' };
      },
    },
    items: store,
    openOrders: new DrizzleEventOpenOrders(db),
    onsaleCalendar: new CachedOnsaleCalendar({ source }),
    nowMs: () => clock.now,
    deadlineMs: () => clock.now + 5_000,
  });
};

const deferralColumns = async (requestId: string) =>
  (await db.pool.query<{ onsale_deferred_since: Date | null; onsale_deferred_until: Date | null }>('select onsale_deferred_since, onsale_deferred_until from event_cancellation_request where id = $1', [requestId])).rows[0]!;

describe('R-T53 ⑩ 온세일 미룸 칸 [실제 PostgreSQL]', () => {
  test('R-T53 ⑩ 창 안의 확정은 두 칸(T−5분·T+60분)을 쓰고, 진행률 쓰기가 지우지 않으며, 다시 띄운 파드는 끝 전에는 일정을 읽지도 보내지도 않고 끝에 보낸 뒤 칸을 지운다', async () => {
    const clock = { now: T - 5 * MIN };
    const eventId = randomUUID();
    await confirmedOrder(eventId);
    await confirmedOrder(eventId);
    const source = new FakeOnsaleOpens();
    source.opens = [{ eventId: randomUUID(), opensAtMs: T, scale: 'LARGE' }];
    const calls: string[] = [];
    const requestId = randomUUID();
    const started = await pod(source, clock, calls).start({ eventId, requestId, kind: 'CANCEL', fault: 'FORCE_MAJEURE', ruledBy: 'commander-1', confirmedBy: 'operator-2' });
    expect(calls).toEqual([]);
    expect(started.status).toBe('RUNNING');
    expect(started.onsaleDeferral).toEqual({ sinceMs: T - 5 * MIN, untilMs: T + 60 * MIN });
    const written = await deferralColumns(requestId);
    expect(written.onsale_deferred_since?.toISOString()).toBe(new Date(T - 5 * MIN).toISOString());
    expect(written.onsale_deferred_until?.toISOString()).toBe(new Date(T + 60 * MIN).toISOString());

    // 진행률 쓰기(실행 끝·멈춤·재개가 쓰는 길)는 미룸 칸을 건드리지 않는다
    await new DrizzleEventRefundStore(db).updateLocked(requestId, (c) => ({ ...c, onsaleDeferral: undefined, updatedAtMs: c.updatedAtMs + 1 }));
    expect((await deferralColumns(requestId)).onsale_deferred_until?.toISOString()).toBe(new Date(T + 60 * MIN).toISOString());

    // 다시 띄운 파드: 끝 −1ms에는 일정도 읽지 않고 보내지 않는다
    const readsBefore = source.reads;
    clock.now = T + 60 * MIN - 1;
    await pod(source, clock, calls).runDue();
    expect(calls).toEqual([]);
    expect(source.reads).toBe(readsBefore);

    // 끝: 창이 없어 두 장을 보내고 칸을 지운다
    clock.now = T + 60 * MIN;
    const after = pod(source, clock, calls);
    await after.runDue();
    expect(calls).toHaveLength(2);
    const cleared = await deferralColumns(requestId);
    expect(cleared).toEqual({ onsale_deferred_since: null, onsale_deferred_until: null });
    expect((await after.get(requestId)).onsaleDeferral).toBeUndefined();
  });

  test('R-T53 ⑩ 두 칸은 함께 있거나 함께 빈다(한쪽만 쓰면 CHECK 위반 23514)', async () => {
    const requestId = randomUUID();
    await new DrizzleEventRefundStore(db).create(
      {
        requestId,
        eventId: randomUUID(),
        kind: 'CANCEL',
        status: 'RUNNING',
        fault: 'FORCE_MAJEURE',
        targetOrders: 0,
        refundTotal: 0,
        compensationTargets: 0,
        compensationTotal: 0,
        progress: { total: 0, done: 0, failed: 0, notApplied: 0, perPg: [] },
        ruledBy: 'commander-1',
        confirmedBy: 'operator-2',
        createdAtMs: T,
        updatedAtMs: T,
      },
      [],
    );
    await expect(db.pool.query('update event_cancellation_request set onsale_deferred_since = $2 where id = $1', [requestId, new Date(T)])).rejects.toMatchObject({ code: '23514' });
    await expect(db.pool.query('update event_cancellation_request set onsale_deferred_until = $2 where id = $1', [requestId, new Date(T)])).rejects.toMatchObject({ code: '23514' });
    await new DrizzleEventRefundStore(db).markOnsaleDeferral(requestId, { sinceMs: T, untilMs: T + 70 * MIN });
    expect(await deferralColumns(requestId)).toEqual({ onsale_deferred_since: new Date(T), onsale_deferred_until: new Date(T + 70 * MIN) });
    expect((await new DrizzleEventRefundStore(db).find(requestId))?.onsaleDeferral).toEqual({ sinceMs: T, untilMs: T + 70 * MIN });
    await new DrizzleEventRefundStore(db).markOnsaleDeferral(requestId, undefined);
    expect(await deferralColumns(requestId)).toEqual({ onsale_deferred_since: null, onsale_deferred_until: null });
  });
});
