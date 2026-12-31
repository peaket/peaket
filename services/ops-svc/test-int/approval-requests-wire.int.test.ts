// 사람이 만드는 승인 업무(SCR-046, FR-062)를 관제 경로에서 purchase-svc의 주문까지 이어 본다.
// 실제 PostgreSQL 18 둘(ops·purchase), purchase-svc의 승인 근거 경로를 실제 HTTP로 부른다. 대역은 팬 계정 원천(identity-svc)과 좌석맵뿐이다.
// 보는 것: 남은 환급액, 같은 멱등 키의 겹침, 요청자·역할 거르기, 같은 때 만든 업무가 쪽 경계에 걸려도 빠지지 않는 이어 보기.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Module } from '@nestjs/common';
import { createDatabase, createExternalHttpClient, createService, type Database, fakeClock, INTERNAL_TOKEN, InternalTokenGuard } from '@peaket/platform';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { migrateOps } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import { HttpApprovalLifecyclePorts } from '../src/modules/approvals/adapters/service-ports.js';
import { type FanAccountSource, HttpPurchaseFanOrders } from '../src/modules/fan-lookup/index.js';
import { FakeIdentity, quiet } from '../test/support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
// purchase-svc 원본(의존 선언 밖 상대 경로, CLAUDE.md '큰 그림' 끝)
import { migratePurchase } from '../../purchase-svc/scripts/migrate.mjs';
import { ApprovalBasisOrders } from '../../purchase-svc/src/modules/booking/application/approval-basis.js';
import { InternalApprovalBasisController } from '../../purchase-svc/src/modules/booking/inbound/internal-approval-basis.controller.js';
import { MemorySeatMap } from '../../purchase-svc/src/modules/inventory/index.js';
import { DrizzleCancellationOrders } from '../../purchase-svc/src/modules/refund/index.js';

const NOW = Date.parse('2026-12-31T01:00:00.000Z');
const DAY = 86_400_000;
const TOKEN = 'approval-requests-wire-token';
const ENV = { PEAKET_ENV: 'ci', PORT: '0', PEAKET_MANAGEMENT_PORT: '0' };
const clock = fakeClock({ now: NOW });
const identity = new FakeIdentity();
const seatMap = new MemorySeatMap();

let pg: PostgresContainer;
let opsDb: Database;
let purchaseDb: Database;
let purchase: Awaited<ReturnType<typeof createService>>;
let ops: Awaited<ReturnType<typeof createService>>;

/** 관제가 고른 팬. 그 계정 하나로만 이어진다 */
const accounts: Pick<FanAccountSource, 'detail'> = { detail: async (accountId) => ({ accountIds: [accountId], view: {} as never }) }; // type-escape: 남은 환급액 조회는 계정 ID만 읽는다 SCR-046

beforeAll(async () => {
  pg = await startPostgres();
  const purchaseDatabaseUrl = pg.url.replace(/\/peaket$/, '/purchase');
  const admin = createDatabase({ url: pg.url, applicationName: 'approval-requests-wire-admin', max: 1 });
  await admin.pool.query('create database purchase');
  await admin.close();
  await migrateOps(pg.url);
  await migratePurchase(purchaseDatabaseUrl);
  opsDb = createDatabase({ url: pg.url, applicationName: 'approval-requests-wire-ops', max: 10 });
  purchaseDb = createDatabase({ url: purchaseDatabaseUrl, applicationName: 'approval-requests-wire-purchase', max: 4 });

  @Module({
    controllers: [InternalApprovalBasisController],
    providers: [{ provide: INTERNAL_TOKEN, useValue: TOKEN }, InternalTokenGuard, { provide: ApprovalBasisOrders, useValue: new ApprovalBasisOrders(new DrizzleCancellationOrders(purchaseDb, seatMap)) }],
  })
  class PurchaseRoot {}
  purchase = await createService({ name: 'purchase-svc', module: PurchaseRoot, env: ENV, clock, logDestination: quiet() });
  const purchaseUrl = `http://127.0.0.1:${(await purchase.listen('127.0.0.1')).port}`;

  const ports = new HttpApprovalLifecyclePorts(purchaseUrl, undefined, TOKEN, () => clock.now());
  const refunds = new HttpPurchaseFanOrders(createExternalHttpClient({ provider: 'purchase-svc', baseUrl: purchaseUrl, timeoutCapMs: 5_000 }), { titleOf: async () => '' }, TOKEN);
  ops = await createService({
    name: 'ops-svc',
    module: AppModule.register({ database: opsDb, background: false, approvals: { lifecycle: { targets: ports, executors: ports } }, fanLookup: { accounts: accounts as FanAccountSource, refunds } }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: quiet(),
    adminAuthz: identity,
  });
}, 600_000);

afterAll(async () => {
  await ops?.close();
  await purchase?.close();
  await opsDb?.close();
  await purchaseDb?.close();
  pg?.stop();
});

/** 확정된 주문. refunded는 앞 티켓부터 이미 환급한 수다 */
async function confirmedOrder(prices: readonly number[], refunded = 0) {
  const [eventId, orderId, accountId] = [randomUUID(), randomUUID(), randomUUID()];
  const seats = prices.map((price) => ({ seatId: randomUUID(), ticketId: randomUUID(), price }));
  seatMap.put(
    { eventId, layoutVersion: 'v1', seatCount: 10, perAccountLimit: 4, saleEndsAtMs: NOW + 6 * DAY, entryOpensAtMs: NOW + 7 * DAY, tierPrices: { R: Math.max(...prices) } },
    seats.map((s, index) => ({ seatId: s.seatId, index, sectionId: 'A', sectionIndex: 0, seatOffset: index, tierId: 'R' })),
  );
  // 주문의 상태 이력 제약은 커밋 때 본다
  const client = await purchaseDb.pool.connect();
  const run = (sql: string, params: unknown[] = []) => client.query(sql, params);
  try {
    await run('begin');
    await run(
      `insert into purchase_order (id, account_id, event_id, status, amount, event_seq, idempotency_key, consent_version, seat_assignment, created_at, hold_id, purchase_session_id)
       values ($1, $2, $3, 'CONFIRMED', $4, 1, $5, 'v1', 'PICK', $6, $7, 'ps-wire')`,
      [orderId, accountId, eventId, prices.reduce((a, b) => a + b, 0), randomUUID(), new Date(NOW - DAY), randomUUID()],
    );
    await run(`insert into order_event (order_id, seq, from_status, to_status, cause, actor, occurred_at) values ($1, 1, null, 'CONFIRMED', 'T1', 'test', $2)`, [orderId, new Date(NOW - DAY)]);
    for (const [n, s] of seats.entries()) await run(`insert into order_item (order_id, line_no, seat_id, tier, section_id, unit_price, ticket_id) values ($1, $2, $3, 'R', 'A', $4, $5)`, [orderId, n + 1, s.seatId, s.price, s.ticketId]);
    for (const s of seats.slice(0, refunded)) {
      await run(
        `insert into order_cancellation (id, order_id, ticket_id, reason, days_before, within_24h, deduction_bp, deduction_amount, refund_amount, status, created_at, status_changed_at)
         values ($1, $2, $3, 'USER', 7, false, 0, 0, $4, 'REFUNDED', $5, $5)`,
        [randomUUID(), orderId, s.ticketId, s.price, new Date(NOW)],
      );
    }
    await run('commit');
  } finally {
    client.release();
  }
  return { orderId, accountId };
}

type Headers = Record<string, string>;
const get = async (url: string, who: Headers) => {
  const r = await ops.http.inject({ method: 'GET', url, headers: who });
  return { status: r.statusCode, body: JSON.parse(r.payload) as Record<string, any> };
};
const create = async (who: Headers, body: object, key: string = randomUUID()) => {
  const r = await ops.http.inject({ method: 'POST', url: '/v1/ops/approval-requests', headers: { ...who, 'content-type': 'application/json', 'idempotency-key': key }, payload: JSON.stringify(body) });
  return { status: r.statusCode, body: JSON.parse(r.payload) as Record<string, any> };
};
const refundOf = (orderId: string, amount: number) => ({ kind: 'SYSTEM_FAULT_REFUND', targetRef: orderId, amount, reasonCode: 'TICKET_NOT_ISSUED', reasonText: '발권이 되지 않았다' });

test('SCR-046 FR-062 남은 환급액을 purchase-svc의 주문에서 읽고, 이미 환급한 표는 뺀다. 남의 주문과 없는 주문은 같은 404다', async () => {
  const agent = identity.ops('cs_agent');
  const { orderId, accountId } = await confirmedOrder([30_000, 40_000], 1);
  expect(await get(`/v1/ops/fans/${accountId}/refund-bases/${orderId}`, agent)).toMatchObject({ status: 200, body: { orderId, refundableAmount: 40_000, entryRecorded: false, entryStartsAt: new Date(NOW + 7 * DAY).toISOString() } });
  for (const [fan, order] of [[randomUUID(), orderId], [accountId, randomUUID()]]) expect((await get(`/v1/ops/fans/${fan}/refund-bases/${order}`, agent)).status).toBe(404);
  // 남은 금액보다 많은 요청은 승인까지 가지 않고 만들 때 거절한다
  expect((await create(agent, refundOf(orderId, 40_001))).status).toBeGreaterThanOrEqual(400);
  expect((await opsDb.pool.query('select 1 from approval_request where target_ref = $1', [orderId])).rowCount).toBe(0);
  expect((await create(agent, refundOf(orderId, 40_000))).status).toBe(201);
});

test('SCR-046 FR-062 같은 멱등 키를 한꺼번에 여섯 번 보내도 업무와 감사가 하나이고 모두 같은 업무를 받는다. 내용이 다르면 422다', async () => {
  const agent = identity.ops('cs_agent');
  const { orderId } = await confirmedOrder([50_000]);
  const key = randomUUID();
  const answers = await Promise.all(Array.from({ length: 6 }, () => create(agent, refundOf(orderId, 50_000), key)));
  expect(answers.map((a) => a.status)).toEqual(Array.from({ length: 6 }, () => 201));
  expect(new Set(answers.map((a) => a.body.approvalId)).size).toBe(1);
  expect((await opsDb.pool.query('select 1 from approval_request where target_ref = $1', [orderId])).rowCount).toBe(1);
  expect((await opsDb.pool.query("select 1 from audit_chain where record_type = 'APPROVAL_REQUESTED' and record_id = $1", [answers[0]!.body.approvalId])).rowCount).toBe(1);
  expect((await create(agent, refundOf(orderId, 10_000), key)).status).toBe(422);
});

test('SCR-046 FR-062 같은 때 만든 업무가 쪽 경계에 걸려도 이어 보기에서 빠지거나 겹치지 않고, 요청자와 역할로 거른다', async () => {
  const [mine, others, approver] = [identity.ops('cs_agent'), identity.ops('cs_agent'), identity.ops('cs_lead')];
  const insert = (requester: Headers, count: number, at: number) =>
    opsDb.pool.query(
      `insert into approval_request (id, kind, target_ref, amount, reason_code, reason_text, requested_by, requester_role, required_approvals, status, due_at, created_at, updated_at, version)
       select gen_random_uuid(), 'SYSTEM_FAULT_REFUND', gen_random_uuid()::text, 1000, 'OTHER', '묶음', $1::uuid, 'cs_agent', 2, 'PENDING_APPROVAL', $2::timestamptz + interval '1 day', $2, $2, 1 from generate_series(1, $3::int) n returning id::text as id`,
      [requester['x-user-id'], new Date(at), count],
    ).then((r) => (r.rows as { id: string }[]).map((x) => x.id));
  const together = await insert(mine, 60, NOW - DAY);
  const older = await insert(mine, 1, NOW - DAY - 1);
  const theirs = await insert(others, 3, NOW - DAY);

  const all = async (who: Headers, conditions: string) => {
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page: { status: number; body: Record<string, any> } = await get(`/v1/ops/approval-requests?limit=7&kind=SYSTEM_FAULT_REFUND${conditions}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, who);
      expect(page.status).toBe(200);
      seen.push(...page.body.items.map((i: { approvalId: string }) => i.approvalId));
      cursor = page.body.nextCursor;
    } while (cursor);
    return seen;
  };
  // 최근 것 먼저, 같은 때면 번호가 큰 것 먼저다
  expect(await all(mine, '&requestedByMe=true')).toEqual([...together.toSorted().toReversed(), ...older]);
  // 요청만 하는 cs_agent는 남의 요청을 보지 못하고, 승인하는 cs_lead는 모두 본다
  const visibleToOther = await all(others, '');
  expect(visibleToOther.filter((id) => [...together, ...older].includes(id))).toEqual([]);
  expect(visibleToOther).toEqual(expect.arrayContaining(theirs));
  expect(await all(approver, '')).toEqual(expect.arrayContaining([...together, ...older, ...theirs]));
});
