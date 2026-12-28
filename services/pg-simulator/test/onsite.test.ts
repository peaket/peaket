// 매표소 단말기 결제의 흉내(ADR-0648, docs/features/payment.md §2.1 '매표소 단말기', docs/features/box-office.md §5·§11 BX-T5·BX-T6).
import { afterEach, describe, expect, it } from 'vitest';
import { buildSimulatorApp, type SimulatorApp } from '../src/index.js';

const KEY = 'sim_sk_test_0123456789abcdef';
const AUTH = { authorization: `Basic ${Buffer.from(`${KEY}:`).toString('base64')}` };
const ORDER = '0195f3a0-0000-7000-8000-000000000001';
const OTHER = '0195f3a0-0000-7000-8000-000000000002';
const REF = `onsite_${ORDER}`;
const START = { paymentKey: REF, orderId: ORDER, amount: 88_000, orderName: '햄릿 2매', terminalId: 'device-1' };

const apps: SimulatorApp[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((a) => a.close()));
});

function make() {
  const app = buildSimulatorApp({ secretKey: KEY, clock: { now: () => Date.parse('2026-11-02T01:00:00.000Z') }, sleep: async () => {}, seed: 7, confirmLatency: { kind: 'none' } });
  apps.push(app);
  const call = async (method: 'GET' | 'POST', url: string, body?: object) => {
    const r = await app.inject({ method, url, headers: AUTH, ...(body === undefined ? {} : { payload: body }) });
    return { status: r.statusCode, body: r.json<Record<string, unknown>>() };
  };
  return {
    app,
    call,
    start: (over: Partial<typeof START> = {}) => call('POST', '/v1/onsite/payments', { ...START, ...over }),
    stop: (ref = REF) => call('POST', `/v1/onsite/payments/${ref}/stop`),
    tap: (body: object, ref = REF) => call('POST', `/sim/onsite/payments/${ref}/tap`, body),
    query: (ref = REF) => call('GET', `/v1/payments/${ref}`),
    waiting: async (q = '') => (await call('GET', `/sim/onsite/payments${q}`)).body.items as Record<string, unknown>[],
    fault: async (f: object) => {
      const r = await app.inject({ method: 'POST', url: '/sim/faults', headers: AUTH, payload: f });
      expect(r.statusCode).toBe(204);
    },
  };
}

describe('시작', () => {
  it('BX-T5 ① 시작한 결제는 단말기에서 카드를 기다리고, 조회하면 처리 중이다', async () => {
    const sim = make();
    expect(await sim.start()).toMatchObject({ status: 200, body: { paymentKey: REF, orderId: ORDER, status: 'IN_PROGRESS', totalAmount: 88_000, approvedAt: null } });
    expect(await sim.waiting()).toEqual([{ paymentKey: REF, orderId: ORDER, orderName: '햄릿 2매', amount: 88_000, terminalId: 'device-1', requestedAt: '2026-11-02T10:00:00.000+09:00', lastDeclineCode: null }]);
    expect(await sim.waiting('?terminalId=device-2')).toEqual([]);
    expect((await sim.query()).body).toMatchObject({ status: 'IN_PROGRESS', orderId: ORDER });
  });

  it('BX-T6 ① 같은 본문을 다시 보내면 결제가 늘지 않고, 본문이 다르면 409다', async () => {
    const sim = make();
    await sim.start();
    expect(await sim.start()).toMatchObject({ status: 200, body: { status: 'IN_PROGRESS' } });
    expect(await sim.start({ amount: 89_000 })).toMatchObject({ status: 409, body: { code: 'ONSITE_PAYMENT_CONFLICT' } });
    expect(await sim.start({ terminalId: 'device-2' })).toMatchObject({ status: 409, body: { code: 'ONSITE_PAYMENT_CONFLICT' } });
    expect(await sim.waiting()).toHaveLength(1);
  });

  it('결제 키는 주문 ID로 만든 것만 받는다', async () => {
    const sim = make();
    expect((await sim.start({ paymentKey: `onsite_${OTHER}` })).status).toBe(400);
    expect((await sim.start({ paymentKey: 'tsim_1' })).status).toBe(400);
    expect(await sim.waiting()).toEqual([]);
  });

  it('온라인 승인 경로로는 단말기 결제를 승인할 수 없다', async () => {
    const sim = make();
    await sim.start();
    expect((await sim.call('POST', '/v1/payments/confirm', { paymentKey: REF, orderId: ORDER, amount: 88_000 })).status).toBe(400);
    expect((await sim.query()).body.status).toBe('IN_PROGRESS');
  });
});

describe('카드 대기', () => {
  it('BX-T6 ② 거절은 결제를 끝내지 않고, 다른 카드로 승인된다', async () => {
    const sim = make();
    await sim.start();
    expect((await sim.query()).body.onsite).toEqual({ lastDeclineCode: null, lastDeclinedAt: null });
    expect(await sim.tap({ result: 'DECLINE', code: 'REJECT_CARD_PAYMENT' })).toMatchObject({ status: 200, body: { status: 'IN_PROGRESS' } });
    expect((await sim.query()).body.onsite).toEqual({ lastDeclineCode: 'REJECT_CARD_PAYMENT', lastDeclinedAt: expect.stringMatching(/\+09:00$/) });
    expect((await sim.waiting())[0]).toMatchObject({ lastDeclineCode: 'REJECT_CARD_PAYMENT' });
    expect(await sim.tap({ result: 'APPROVE' })).toMatchObject({ status: 200, body: { status: 'DONE', totalAmount: 88_000 } });
    expect(await sim.waiting()).toEqual([]);
    expect(await sim.tap({ result: 'APPROVE' })).toMatchObject({ status: 409, body: { code: 'NOT_WAITING_FOR_CARD' } });
  });

  it('BX-T6 ③ 다른 금액으로 승인하면 조회·원장이 실제로 빠진 금액을 답한다', async () => {
    const sim = make();
    await sim.start();
    await sim.tap({ result: 'APPROVE', amount: 8_800 });
    expect((await sim.query()).body).toMatchObject({ status: 'DONE', totalAmount: 8_800, balanceAmount: 8_800 });
  });

  it('승인된 결제는 다른 결제와 같이 거래로 나오고 부분 취소된다', async () => {
    const sim = make();
    await sim.start();
    await sim.tap({ result: 'APPROVE' });
    expect(await sim.call('POST', `/v1/payments/${REF}/cancel`, { cancelReason: '관객 변심', cancelAmount: 8_800 })).toMatchObject({ status: 200, body: { status: 'PARTIAL_CANCELED', balanceAmount: 79_200 } });
    const rows = (await sim.app.inject({ method: 'GET', url: '/v1/transactions?startDate=2026-11-02T00:00:00&endDate=2026-11-03T00:00:00', headers: AUTH })).json<Record<string, unknown>[]>();
    expect(rows.map((r) => [r.paymentKey, r.status, r.amount])).toEqual([[REF, 'DONE', 88_000], [REF, 'PARTIAL_CANCELED', 8_800]]);
    const ledger = (await sim.app.inject({ method: 'GET', url: '/sim/ledger', headers: AUTH })).body;
    expect(JSON.parse(ledger)).toMatchObject({ payment_ref: REF, amount: 88_000, canceled_amount: 8_800 });
  });
});

describe('그만두기', () => {
  it('BX-T5 ② 그만둔 뒤에 댄 카드는 승인되지 않고, 다시 시작해도 열리지 않는다', async () => {
    const sim = make();
    await sim.start();
    expect(await sim.stop()).toMatchObject({ status: 200, body: { status: 'EXPIRED' } });
    expect(await sim.stop()).toMatchObject({ status: 200, body: { status: 'EXPIRED' } });
    expect(await sim.tap({ result: 'APPROVE' })).toMatchObject({ status: 409, body: { code: 'NOT_WAITING_FOR_CARD' } });
    expect(await sim.start()).toMatchObject({ status: 409, body: { code: 'ONSITE_PAYMENT_CLOSED' } });
    expect((await sim.query()).body.status).toBe('EXPIRED');
  });

  it('BX-T5 ③ 시작보다 먼저 온 그만두기도 그 주문을 닫는다', async () => {
    const sim = make();
    expect((await sim.stop()).status).toBe(200);
    expect((await sim.query()).body).toMatchObject({ status: 'EXPIRED', orderId: ORDER, approvedAt: null });
    expect(await sim.start()).toMatchObject({ status: 409, body: { code: 'ONSITE_PAYMENT_CLOSED' } });
    expect(await sim.waiting()).toEqual([]);
  });

  it('BX-T5 ④ 이미 승인된 결제는 그만둘 수 없고 승인이 그대로다', async () => {
    const sim = make();
    await sim.start();
    await sim.tap({ result: 'APPROVE' });
    expect(await sim.stop()).toMatchObject({ status: 409, body: { code: 'ALREADY_APPROVED_PAYMENT' } });
    expect((await sim.query()).body.status).toBe('DONE');
  });
});

describe('장애 넣기', () => {
  it.each([
    ['onsite-start', false, []],
    ['onsite-start', true, ['IN_PROGRESS']],
  ] as const)('BX-T5 ⑤ %s가 답 없이 끝나면(처리됨 %s) 처리된 때만 단말기에 뜬다', async (op, applied, statuses) => {
    const sim = make();
    await sim.fault({ op, kind: 'pg-error', applied, orderId: ORDER, times: 1 });
    expect((await sim.start()).status).toBe(500);
    expect((await sim.waiting()).map(() => 'IN_PROGRESS')).toEqual(statuses);
    expect((await sim.start()).status).toBe(200);
    expect(await sim.waiting()).toHaveLength(1);
  });

  it('BX-T5 ⑥ 그만두기의 답을 잃어도 처리됐으면 닫혀 있다', async () => {
    const sim = make();
    await sim.start();
    await sim.fault({ op: 'onsite-stop', kind: 'pg-error', applied: true, times: 1 });
    expect((await sim.stop()).status).toBe(500);
    expect((await sim.query()).body.status).toBe('EXPIRED');
  });
});
