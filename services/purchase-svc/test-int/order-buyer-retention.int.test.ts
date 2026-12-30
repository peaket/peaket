// V-T32 ⑩ 예매자 이름·연락처의 분리 보관과 5년 뒤 파기(FR-044, ADR-0555, docs/data.md §6). 실제 PostgreSQL 18, 서비스 역할(purchase_app)로 돈다.
// 지우면 안 되는 주문을 남기는지를 먼저 본다: 끝나지 않은 결제·환불·배상, 분쟁·수사 표시, 기한 하루 전.
import { randomUUID } from 'node:crypto';
import { createDatabase, type Database, ensureOutboxPartitions, fakeClock, uuidv7 } from '@peaket/platform';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { seedRow } from '../../../packages/platform/test-int/seed-row.js';
import { serviceStage, type ServiceStage } from '../../../packages/platform/test-int/partition-service-stage.js';
import { urlOf } from '../../../packages/platform/test-int/partition-stage.js';
import { migratePurchase } from '../scripts/migrate.mjs';
import { DrizzleAuthorityOrders } from '../src/modules/authority-data/index.js';
import { DrizzleOrderBuyerRetention, orderBuyerRetentionTasks } from '../src/modules/booking/adapters/db/drizzle-order-buyer-retention.js';
import { DrizzleRetentionHolds } from '../src/modules/booking/index.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const DAY = 86_400_000;
/** 오늘 04:30(한국 시각). 마이그레이션이 만든 Outbox 파티션이 오늘 날짜라 오늘을 쓴다 */
const NOW = Math.floor((Date.now() + 9 * 3_600_000) / DAY) * DAY - 4.5 * 3_600_000;
const clock = fakeClock({ now: NOW });
/** 지금부터 달력으로 years년 앞, days일 뒤 */
const at = (years: number, days = 0) => {
  const d = new Date(NOW + days * DAY);
  d.setUTCFullYear(d.getUTCFullYear() - years);
  return d;
};

let container: PostgresContainer | undefined;
let s: ServiceStage;
let owner: Database;
let app: Database;
let store: DrizzleOrderBuyerRetention;

beforeAll(async () => {
  container = await startPostgres();
  s = await serviceStage({ adminUrl: container.url, db: 'purchase', migrate: migratePurchase });
  owner = createDatabase({ url: s.ownerUrl, applicationName: 'order-buyer-owner', max: 4 });
  app = createDatabase({ url: urlOf(container.url, 'partition_functions', s.logins.app), applicationName: 'order-buyer-app', max: 4 });
  await ensureOutboxPartitions(owner, clock);
  store = new DrizzleOrderBuyerRetention(app, clock);
}, 300_000);
afterAll(async () => {
  await Promise.allSettled([app?.close(), owner?.close(), s?.close()]);
  container?.stop();
});
beforeEach(async () => {
  await owner.pool.query('truncate purchase_order, retention.withdrawn_account, merged_account cascade');
  await owner.pool.query("delete from outbox where topic = 'audit.data-erased'");
});

async function order(o: { account?: string; createdAt?: Date; status?: string; lastEventAt?: Date } = {}): Promise<string> {
  const createdAt = o.createdAt ?? at(5);
  const id = uuidv7(fakeClock({ now: createdAt.getTime() }));
  const status = o.status ?? 'CONFIRMED';
  const client = await owner.pool.connect();
  try {
    await client.query('begin');
    await seedRow({ pool: client }, 'purchase_order', { id, account_id: o.account ?? randomUUID(), status, event_seq: 1, buyer_name: '홍길동', buyer_phone: '+821000000000', created_at: createdAt });
    await seedRow({ pool: client }, 'order_event', { order_id: id, seq: 1, to_status: status, occurred_at: o.lastEventAt ?? createdAt });
    await client.query('commit');
  } finally {
    client.release();
  }
  return id;
}

const named = async (): Promise<string[]> => (await owner.pool.query<{ id: string }>('select id::text as id from purchase_order where buyer_name is not null and buyer_phone is not null order by id')).rows.map((r) => r.id);
const kept = async () => (await owner.pool.query<{ id: string; name: string; phone: string; delete_at: Date }>('select order_id::text as id, buyer_name as name, buyer_phone as phone, delete_at from retention.order_buyer order by order_id')).rows;
const recorded = async (target: string): Promise<string[]> =>
  (await owner.pool.query<{ payload: Buffer }>("select payload from outbox where topic = 'audit.data-erased' order by id")).rows
    .map((r) => JSON.parse(r.payload.toString()) as { target: string; refs: string[] })
    .filter((r) => r.target === target)
    .flatMap((r) => r.refs);
const run = async (name: string) => orderBuyerRetentionTasks(app, clock).find((t) => t.name === name)!.run();

describe('V-T32 ⑩ 예매자 정보 5년 뒤 파기', () => {
  test('V-T32 ⑩ 끝나지 않은 일이나 분쟁·수사 표시가 있는 주문은 기한이 지나도 남긴다', async () => {
    const statuses = ['CREATED', 'AUTHENTICATED', 'ACCEPTED', 'RESERVED', 'AWAITING_DEPOSIT', 'APPROVED', 'UNKNOWN'];
    const open: string[] = [];
    for (const status of statuses) open.push(await order({ status }));
    const cancellation = randomUUID();
    await seedRow(owner, 'event_cancellation_request', { id: cancellation });
    const guards: [string, Record<string, unknown>][] = [
      ['order_cancellation', { status: 'REFUND_PENDING' }],
      ['order_compensation', { status: 'FAILED' }],
      ['approval_refund', { status: 'REQUESTED' }],
      ['event_refund_item', { status: 'UNKNOWN', request_id: cancellation }],
      ['compensation', { status: 'ACCOUNT_PENDING', event_cancellation_request_id: cancellation, account_id: randomUUID() }],
      ['retention.order_hold', { reason: 'DISPUTE' }],
      ['retention.order_hold', { reason: 'INVESTIGATION' }],
    ];
    for (const [table, values] of guards) {
      const id = await order({});
      await seedRow(owner, table, { order_id: id, ...values });
      open.push(id);
    }
    expect(await store.purgeBatch(100)).toBe(0);
    expect(await named()).toEqual([...open].sort());

    // 끝나면 지운다
    await owner.pool.query('delete from retention.order_hold');
    expect(await store.purgeBatch(100)).toBe(2);
  });

  test('V-T32 ⑩-2 5년이 되는 날 지우고 하루 전에는 남기며, 취소가 늦으면 취소부터 5년이다', async () => {
    const due = await order({ createdAt: at(5) });
    const tomorrow = await order({ createdAt: at(5, 1) });
    const lateCancel = await order({ createdAt: at(6), status: 'REFUNDED', lastEventAt: at(5, 1) });
    const oldCancel = await order({ createdAt: at(6), status: 'REFUNDED', lastEventAt: at(5) });
    expect(await run('order-buyer-retention')).toMatchObject({ deleted: 2, stopped: 'done' });
    expect(await named()).toEqual([tomorrow, lateCancel].sort());
    expect((await recorded('order-buyer')).sort()).toEqual([due, oldCancel].sort());
    // 주문 행은 남는다. 다시 돌려도 지울 것이 없고 기록도 늘지 않는다
    expect((await owner.pool.query('select 1 from purchase_order')).rowCount).toBe(4);
    expect(await run('order-buyer-retention')).toMatchObject({ deleted: 0 });
    expect(await recorded('order-buyer')).toHaveLength(2);
  });

  test('V-T32 ⑩-3 한 번에 정한 수까지만 지우고, 다음 묶음이 이어서 끝낸다', async () => {
    for (let i = 0; i < 5; i++) await order({ createdAt: at(6, i) });
    expect(await store.purgeBatch(2)).toBe(2);
    expect(await named()).toHaveLength(3);
    // 두 정비가 겹쳐도 같은 주문을 두 번 지우지 않는다
    expect((await Promise.all([store.purgeBatch(2), store.purgeBatch(2)])).reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(3);
    while ((await store.purgeBatch(2)) > 0);
    expect(await named()).toEqual([]);
    const refs = await recorded('order-buyer');
    expect(refs).toHaveLength(5);
    expect(new Set(refs).size).toBe(5);
  });
});

describe('V-T32 ⑪ 탈퇴 회원 예매자 정보의 분리 보관', () => {
  test('V-T32 ⑪ 탈퇴한 계정의 끝난 주문만 옮기고, 끝나지 않은 주문은 끝난 뒤 옮긴다. 병합된 옛 계정의 주문도 옮긴다', async () => {
    const gone = randomUUID();
    const absorbed = randomUUID();
    await seedRow(owner, 'merged_account', { absorbed_account_id: absorbed, representative_account_id: gone });
    const mine = await order({ account: gone, createdAt: at(1) });
    const old = await order({ account: absorbed, createdAt: at(2) });
    const waiting = await order({ account: gone, createdAt: at(0, -2), status: 'APPROVED' });
    const other = await order({ createdAt: at(1) });
    await store.add(gone);
    await store.add(gone);
    expect(await run('order-buyer-separate')).toMatchObject({ deleted: 2, forgotten: 0 });
    expect(await named()).toEqual([waiting, other].sort());
    const rows = await kept();
    expect(rows.map((r) => r.id)).toEqual([mine, old].sort());
    expect(rows.every((r) => r.name === '홍길동' && r.phone === '+821000000000')).toBe(true);
    expect(rows.find((r) => r.id === mine)!.delete_at.getTime()).toBe(at(-4).getTime());
    expect((await recorded('order-buyer-separate')).sort()).toEqual([mine, old].sort());

    await owner.pool.query("begin; insert into order_event (order_id, seq, to_status, cause, actor, occurred_at) values ('" + waiting + "', 2, 'CONFIRMED', 't', 't', now()); update purchase_order set status = 'CONFIRMED', event_seq = 2 where id = '" + waiting + "'; commit");
    await owner.pool.query("update retention.withdrawn_account set withdrawn_at = withdrawn_at - interval '2 days'");
    expect(await run('order-buyer-separate')).toMatchObject({ deleted: 1, forgotten: 1 });
    expect(await named()).toEqual([other]);
    expect((await owner.pool.query('select 1 from retention.withdrawn_account')).rowCount).toBe(0);
  });

  test('V-T32 ⑪-2 옮긴 정보도 5년이 되면 지우고, 표시가 있으면 남긴다', async () => {
    const gone = randomUUID();
    const due = await order({ account: gone, createdAt: at(5) });
    const held = await order({ account: gone, createdAt: at(5) });
    const early = await order({ account: gone, createdAt: at(5, 1) });
    await store.add(gone);
    await run('order-buyer-separate');
    await seedRow(owner, 'retention.order_hold', { order_id: held, reason: 'INVESTIGATION' });
    expect(await run('order-buyer-retention')).toMatchObject({ deleted: 1 });
    expect((await kept()).map((r) => r.id)).toEqual([held, early].sort());
    expect(await recorded('order-buyer')).toEqual([due]);
  });

  test('V-T32 ⑪-3 서비스 역할은 옮긴 이름을 읽지 못하고, 수사기관 자료 추출만 탈퇴 회원의 이름까지 낸다', async () => {
    const gone = randomUUID();
    const mine = await order({ account: gone, createdAt: at(1) });
    await store.add(gone);
    await run('order-buyer-separate');
    await expect(app.pool.query('select buyer_name from retention.order_buyer')).rejects.toThrow(/permission denied/);
    // 표시는 걸 수 있지만(ADR-0586) 건 때를 바꾸거나 다른 주문으로 옮기지는 못한다
    for (const change of ['held_at = now()', 'order_id = gen_random_uuid()']) await expect(app.pool.query(`update retention.order_hold set ${change}`), change).rejects.toThrow(/permission denied/);
    const authority = new DrizzleAuthorityOrders(app);
    const scope = { item: 'BUYER_INFO' as const, accountIds: [gone] };
    expect(await authority.countOrders(scope, { statementTimeoutMs: 5_000 })).toBe(1);
    expect(await authority.ordersAfter(scope, undefined, 10, { statementTimeoutMs: 5_000 })).toMatchObject([{ id: mine, buyerName: '홍길동', buyerPhone: '+821000000000', retained: true }]);
    // 같은 연결을 다음 질의가 써도 역할은 돌아와 있다
    await expect(app.pool.query('select buyer_name from retention.order_buyer')).rejects.toThrow(/permission denied/);
  });
});

describe('V-T32 ⑩ 관제가 거는 보전 표시(ADR-0586)', () => {
  const holds = () => new DrizzleRetentionHolds(app, clock);
  const run = async (name: string) => orderBuyerRetentionTasks(app, clock).find((t) => t.name === name)!.run();

  test('V-T32 ⑩-보전 ① 앱 역할로 예매번호로 찾아 걸면 기한이 지나도 남고, 풀면 다음 정비에 지워진다', async () => {
    const id = await order();
    await owner.pool.query('update purchase_order set booking_no = $2 where id = $1', [id, '2021122500001']);
    expect(await holds().find('ORDER', '2021122500001')).toEqual({ state: 'PRESENT', targetId: id, hold: null });
    expect(await holds().set('ORDER', id, 'DISPUTE')).toEqual({ state: 'PRESENT', targetId: id, hold: 'DISPUTE' });
    // 다시 보내도 같고, 건 때는 바뀌지 않는다
    const heldAt = async () => (await owner.pool.query<{ at: Date }>('select held_at as at from retention.order_hold')).rows.map((r) => r.at.getTime());
    const first = await heldAt();
    await holds().set('ORDER', id, 'INVESTIGATION');
    expect(await heldAt()).toEqual(first);
    await run('order-buyer-retention');
    expect(await named()).toEqual([id]);
    expect(await holds().set('ORDER', id, null)).toEqual({ state: 'PRESENT', targetId: id, hold: null });
    await run('order-buyer-retention');
    expect(await named()).toEqual([]);
  });

  test('V-T32 ⑩-보전 ② 탈퇴해 옮겨 둔 예매자 정보에도 걸린다', async () => {
    const id = await order();
    await owner.pool.query("insert into retention.order_buyer (order_id, buyer_name, buyer_phone, moved_at, delete_at) select id, buyer_name, buyer_phone, now(), $2 from purchase_order where id = $1", [id, new Date(NOW - DAY)]);
    await owner.pool.query('update purchase_order set buyer_name = null, buyer_phone = null where id = $1', [id]);
    expect(await holds().set('ORDER', id, 'INVESTIGATION')).toMatchObject({ state: 'SEPARATED', hold: 'INVESTIGATION' });
    await run('order-buyer-retention');
    expect((await kept()).map((r) => r.id)).toEqual([id]);
  });

  test('V-T32 ⑩-보전 ③ 이미 지운 주문과 없는 주문에는 걸지 않는다', async () => {
    const id = await order();
    await run('order-buyer-retention');
    expect(await holds().set('ORDER', id, 'DISPUTE')).toEqual({ state: 'ERASED', targetId: id, hold: null });
    expect((await holds().set('ORDER', randomUUID(), 'DISPUTE')).state).toBe('NOT_FOUND');
    expect((await holds().find('ORDER', '없음')).state).toBe('NOT_FOUND');
    expect((await owner.pool.query('select 1 from retention.order_hold')).rows).toHaveLength(0);
  });
});
