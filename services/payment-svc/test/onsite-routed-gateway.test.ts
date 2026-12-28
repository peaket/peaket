// 온라인 결제와 매표소 단말기 결제를 한 결제사로 묶는 길(ADR-0648, docs/features/payment.md §2.1 '매표소 단말기'·§8, docs/features/box-office.md §11 BX-T5·BX-T11).
// 두 어댑터는 결제사 흉내 서버에 붙인 실제 것이다. 두 주소가 같은 흉내 서버일 때와 다른 서버일 때를 나눠 본다.
import { randomUUID } from 'node:crypto';
import { buildSimulatorApp, type SimulatorApp } from '@peaket/pg-simulator';
import { fakeClock } from '@peaket/platform';
import { afterEach, describe, expect, test } from 'vitest';
import { withOnsiteGateway } from '../src/modules/payment/adapters/pg/onsite-routed-gateway.js';
import { SimulatorOnsiteGateway } from '../src/modules/payment/adapters/pg/simulator-onsite-gateway.js';
import { TossPaymentGateway } from '../src/modules/payment/adapters/pg/toss-gateway.js';
import type { ListTransactionsResult, PaymentGatewayPort } from '../src/modules/payment/domain/payment-gateway.js';
import { isQueryOutage } from '../src/modules/payment/domain/pg-circuit.js';
import { simulatorFetch } from './support/simulator-fetch.js';

const KEY = 'sim_sk_test_0123456789abcdef';
const NOW = Date.parse('2027-01-09T08:00:00.000Z');
const HEADERS = { authorization: `Basic ${Buffer.from(`${KEY}:`).toString('base64')}` };

const apps: SimulatorApp[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((a) => a.close()));
});

function server(): SimulatorApp {
  const app = buildSimulatorApp({ secretKey: KEY, clock: { now: () => NOW }, sleep: async () => {}, confirmLatency: { kind: 'none' } });
  apps.push(app);
  return app;
}
const post = async (app: SimulatorApp, url: string, payload: object) => (await app.inject({ method: 'POST', url, headers: HEADERS, payload })).json<Record<string, unknown>>();

function routed(online: SimulatorApp, onsite: SimulatorApp): PaymentGatewayPort {
  const clock = fakeClock({ now: NOW });
  const toss = new TossPaymentGateway({ baseUrl: 'http://online.test', secretKey: KEY, clientKey: 'sim_ck_x', clock, fetch: simulatorFetch(online) });
  const terminal = new SimulatorOnsiteGateway('TOSS', { baseUrl: 'http://onsite.test', secretKey: KEY, clock, fetch: simulatorFetch(onsite) });
  return withOnsiteGateway([toss], terminal)[0]!;
}

/** 온라인 결제 하나를 승인하고 결제 참조를 준다 */
async function payOnline(app: SimulatorApp, amount: number): Promise<string> {
  const orderId = randomUUID();
  const { paymentKey } = await post(app, '/sim/authenticate', { orderId, amount });
  expect((await post(app, '/v1/payments/confirm', { paymentKey, orderId, amount })).status).toBe('DONE');
  return String(paymentKey);
}
async function payOnsite(app: SimulatorApp, amount: number): Promise<string> {
  const orderId = randomUUID();
  const paymentKey = `onsite_${orderId}`;
  await post(app, '/v1/onsite/payments', { paymentKey, orderId, amount, orderName: '햄릿', terminalId: 'device-1' });
  expect((await post(app, `/sim/onsite/payments/${paymentKey}/tap`, { result: 'APPROVE' })).status).toBe('DONE');
  return paymentKey;
}

/** 대사처럼 커서가 끝날 때까지 읽는다 */
async function listAll(gateway: PaymentGatewayPort, limit: number): Promise<string[]> {
  const refs: string[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 20; page += 1) {
    const r: ListTransactionsResult = await gateway.listTransactions({ fromMs: NOW - 3_600_000, toMs: NOW + 3_600_000, limit, ...(cursor === undefined ? {} : { cursor }) });
    if (r.kind !== 'PAGE') throw new Error('거래 조회가 실패했다');
    refs.push(...r.items.map((i) => i.paymentRef));
    if (r.nextCursor === undefined) return refs;
    cursor = r.nextCursor;
  }
  throw new Error('거래 조회가 끝나지 않는다');
}

describe('대사의 거래 조회', () => {
  test.each([
    ['같은 서버', true, 1],
    ['같은 서버', true, 100],
    ['다른 서버', false, 1],
    ['다른 서버', false, 100],
  ])('BX-T11 ① %s에서 온라인과 단말기 거래가 빠짐도 겹침도 없이 한 번씩 나온다(묶음 %3$d건)', async (_what, isSame, limit) => {
    const online = server();
    const onsite = isSame ? online : server();
    const refs = [await payOnline(online, 10_000), await payOnsite(onsite, 20_000), await payOnline(online, 30_000), await payOnsite(onsite, 40_000)];
    expect((await listAll(routed(online, onsite), limit)).sort()).toEqual([...refs].sort());
  });

  test('BX-T11 ② 단말기 쪽이 답하지 않으면 그 묶음은 실패다(온라인만 보고 대사를 끝내지 않는다)', async () => {
    const online = server();
    const onsite = server();
    await payOnline(online, 10_000);
    const gateway = routed(online, onsite);
    const first = await gateway.listTransactions({ fromMs: NOW - 1, toMs: NOW + 1_000, limit: 100 });
    if (first.kind !== 'PAGE' || first.nextCursor === undefined) throw new Error('단말기 거래로 이어지지 않았다');
    await onsite.close();
    apps.splice(apps.indexOf(onsite), 1);
    expect(await gateway.listTransactions({ fromMs: NOW - 1, toMs: NOW + 1_000, limit: 100, cursor: first.nextCursor })).toEqual({ kind: 'UNKNOWN' });
  });
});

describe('조회와 취소', () => {
  test('BX-T11 ③ 참조를 보고 맞는 서버로 간다: 단말기 결제의 부분 취소가 단말기 쪽 원장에서 일어난다', async () => {
    const online = server();
    const onsite = server();
    const [onlineRef, onsiteRef] = [await payOnline(online, 10_000), await payOnsite(onsite, 20_000)];
    const gateway = routed(online, onsite);
    expect(await gateway.cancel({ paymentRef: onsiteRef, amount: 2_000, reason: '당일 취소 공제', idemKey: 'cancel-onsite-1' })).toEqual({ outcome: 'CANCELLED', balanceAmount: 18_000 });
    expect(await gateway.query(onsiteRef)).toMatchObject({ kind: 'FOUND', status: 'PARTIAL_CANCELED', amount: 20_000, balanceAmount: 18_000 });
    expect(await gateway.query(onlineRef)).toMatchObject({ kind: 'FOUND', status: 'APPROVED', amount: 10_000, balanceAmount: 10_000 });
    expect((await gateway.rawQuery!(onsiteRef)).outcome).toBe('FOUND');
  });

  test('BX-T11 ④ 단말기 결제의 조회 답에는 카드 칸이 없다(조사용 결제 수단 가명을 만들지 않는다) [ASVS v5.0.0-14.2.4]', async () => {
    const app = server();
    const [onlineRef, onsiteRef] = [await payOnline(app, 10_000), await payOnsite(app, 20_000)];
    const gateway = routed(app, app);
    expect(await gateway.query(onlineRef)).toHaveProperty('card');
    expect(await gateway.query(onsiteRef)).not.toHaveProperty('card');
  });

  test('BX-T5 ⑭ 단말기 쪽 장애는 온라인 채널의 서킷에 일시 장애로 세지 않는다', async () => {
    const online = server();
    const onsite = server();
    const onsiteRef = await payOnsite(onsite, 20_000);
    const fault = { op: 'query', kind: 'pg-error', applied: false };
    for (const app of [online, onsite]) expect((await app.inject({ method: 'POST', url: '/sim/faults', headers: HEADERS, payload: fault })).statusCode).toBe(204);
    const gateway = routed(online, onsite);
    expect(isQueryOutage(await gateway.query('tsim_any'))).toBe(true);
    const answer = await gateway.query(onsiteRef);
    expect(answer.kind).toBe('UNKNOWN');
    expect(isQueryOutage(answer)).toBe(false);
  });

  test('BX-T5 ⑮ 온라인 결제창·승인 능력은 묶기 전과 같다(결제사 고르기에 단말기가 나오지 않는다, POL-036)', () => {
    const app = server();
    const toss = new TossPaymentGateway({ baseUrl: 'http://online.test', secretKey: KEY, clientKey: 'sim_ck_x', fetch: simulatorFetch(app) });
    const gateway = routed(app, app);
    expect(gateway.capabilities()).toEqual(toss.capabilities());
    expect(gateway.checkout({ orderId: randomUUID(), orderName: '햄릿', amount: 10_000 }, { attemptId: 'a', successUrl: 'http://s', failUrl: 'http://f' }, 'CARD')).toHaveProperty('toss');
  });
});

describe('묶기', () => {
  test('BX-T5 ⑯ 단말기 매출이 들어갈 결제사의 온라인 설정이 없으면 시작하지 않는다', () => {
    const terminal = new SimulatorOnsiteGateway('TOSS', { baseUrl: 'http://onsite.test', secretKey: KEY });
    expect(() => withOnsiteGateway([], terminal)).toThrow(/PEAKET_PG_ONSITE_CHANNEL/);
    expect(withOnsiteGateway([], undefined)).toEqual([]);
  });
});
