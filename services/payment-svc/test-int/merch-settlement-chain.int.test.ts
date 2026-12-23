// 상품 주문에서 정산서와 '정산 대기' 금액까지 두 서비스를 이어 본다(계획 FEAT-partner-merch-money-2026-12-23 MV-01~MV-04, MV-06~MV-08, MV-17, FR-062, POL-039).
// 정본: docs/features/settlement.md §4.5(정산 기준일 표, 금액과 수수료), ADR-0525 결정 1·2·4.
// core-svc의 실제 HTTP와 payment-svc의 실제 원천 클라이언트(HttpProductSettlementSource)·Settlements를 한 자료로 잇는다. 그래서 두 서비스 사이의 칸 이름을 정하지 않는다.
// 같은 시험을 메모리 저장소와 실제 PostgreSQL 두 벌로 돌린다(짝 가짜의 행동 짝). core는 core_app, payment는 앱 역할로 접속한다.
// 의존 선언 밖 상대 경로로 core-svc 원본을 읽는다(merch-path-e2e와 같다).
import 'reflect-metadata';
import { createDatabase, createService, type Database, ensureOutboxPartitions, fakeClock, systemClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { Writable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { migrateCore } from '../../core-svc/scripts/migrate.mjs';
import { AppModule as CoreAppModule } from '../../core-svc/src/app.module.js';
import { DrizzleMerchOrderStore } from '../../core-svc/src/modules/shop/adapters/db/drizzle-merch-store.js';
import { MemoryHeldTickets, MemoryMerchOrderStore, MemoryMerchPayments, MemoryMerchStock, type MerchOrderItemRecord, type MerchOrderRecord } from '../../core-svc/src/modules/shop/index.js';
import { FakeIdentity, testMedia } from '../../core-svc/test/support.js';
import { loginFor } from '../../core-svc/test-int/roles.js';
import { migratePayment } from '../scripts/migrate.mjs';
import { DrizzleSettlementStore, HttpProductSettlementSource, ManualPortonePayoutGateway, MemoryReauthVerifier, MemorySettlementPaymentSource, MemorySettlementStore, refundReceivable, Settlements, UnavailableTossPayoutGateway } from '../src/modules/settlement/index.js';
import { noApprovals, noSaleSuspensions } from '../test/settlement-support.js';
import { failingWrites, type FailingWrites } from './failing-writes.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const TOKEN = 'merch-money-chain-token';
/** 새 내부 경로(계획 §6.2). 답의 모양은 정하지 않는다 */
const AWAITING_PATH = '/internal/v1/shop/product-settlement-awaiting';
const quiet = () => new Writable({ write: (_c, _e, cb) => cb() });

const DAY = 86_400_000;
/** KST 날짜의 정오. 하루 경계는 이 시험이 보는 것이 아니다(기준일 표의 경계는 core-svc 단위 시험) */
const noon = (date: string) => new Date(`${date}T12:00:00+09:00`);
const plus = (date: string, days: number) => new Date(noon(date).getTime() + days * DAY + 9 * 3_600_000).toISOString().slice(0, 10);

/** 정산 주(월~일). 계산은 다음 주 첫 영업일 06시 KST다 */
const WEEKS = [
  { from: '2026-11-02', to: '2026-11-08', due: '2026-11-04' },
  { from: '2026-11-09', to: '2026-11-15', due: '2026-11-11' },
  { from: '2026-11-16', to: '2026-11-22', due: '2026-11-18' },
] as const;
type WeekNo = 0 | 1 | 2;
const calcAt = (w: WeekNo) => new Date(`${plus(WEEKS[w].to, 1)}T06:00:00+09:00`).getTime();
/** 굿즈 택배(에스크로 아님)는 받은 날부터 7일이 지난 다음 날이 기준일이다(§4.5 표) */
const deliveredFor = (w: WeekNo) => noon(plus(WEEKS[w].due, -8));
const BEFORE = Date.parse('2026-10-26T03:00:00.000Z');

type ItemPatch = Partial<Pick<MerchOrderItemRecord, 'status' | 'shippedAt' | 'deliveredAt' | 'pickedUpAt' | 'returnRequestedAt' | 'returnResolvedAt' | 'refundedAmount'>>;
type Clock = ReturnType<typeof fakeClock>;

interface World {
  clock: Clock;
  settlements: Settlements;
  insert(order: MerchOrderRecord, items: MerchOrderItemRecord[]): Promise<void>;
  patch(itemId: string, p: ItemPatch): Promise<void>;
  confirmPurchase(orderId: string, at: Date): Promise<void>;
  /** 결제사 취소까지 끝난 환급 한 건. 항목 상태는 바꾸지 않는다 */
  refund(orderId: string, itemIds: readonly string[], amount: number, at?: Date): Promise<void>;
  /** 같은 저장소를 쓰는 다른 파드 */
  otherPod: Settlements;
  store: MemorySettlementStore | DrizzleSettlementStore;
  otherStore: MemorySettlementStore | DrizzleSettlementStore;
  link: Link;
  /** core-svc에 온 내부 요청을 그대로 보낸다 */
  core(url: string, headers?: Record<string, string>): Promise<{ statusCode: number; payload: string }>;
  /** 정산서에 든 항목 알리기를 그대로 보낸다. 상태 코드만 준다 */
  mark(headers: Record<string, string>, payload: object): Promise<number>;
  /** 실제 PostgreSQL일 때만: 이 일을 하는 동안 core-svc가 보낸 주문 표 질의 */
  queriesDuring?(work: () => Promise<unknown>): Promise<{ text: string; values: unknown[] }[]>;
  admin?: Database;
  /** 실제 PostgreSQL일 때만: payment의 n번째 쓰기를 실패시킨다 */
  writes?: FailingWrites;
}

/** 두 서비스 사이. 시험이 끊거나 사이에 끼어든다 */
interface Link {
  /** 이 글이 든 경로는 503이다 */
  down: string | undefined;
  /** payment가 정산 원천을 읽은 뒤, 정산서를 쓰기 전 */
  afterItems: (() => Promise<void>) | undefined;
}

const COLUMN: Record<keyof ItemPatch, string> = {
  status: 'status',
  shippedAt: 'shipped_at',
  deliveredAt: 'delivered_at',
  pickedUpAt: 'picked_up_at',
  returnRequestedAt: 'return_requested_at',
  returnResolvedAt: 'return_resolved_at',
  refundedAmount: 'refunded_amount',
};

let pgc: PostgresContainer | undefined;
const closers: (() => Promise<unknown> | unknown)[] = [];

/** payment가 부를 core의 주소. 받은 요청을 그대로 core의 HTTP 처리기에 넘긴다 */
async function front(core: Awaited<ReturnType<typeof createService>>, link: Link): Promise<string> {
  const server: Server = createServer((req, res) => {
    void (async () => {
      if (link.down !== undefined && req.url?.includes(link.down)) return void res.writeHead(503).end();
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const r = await core.http.inject({ method: req.method === 'POST' ? 'POST' : 'GET', url: req.url ?? '/', headers: req.headers as Record<string, string>, ...(chunks.length > 0 ? { payload: Buffer.concat(chunks) } : {}) });
      res.writeHead(r.statusCode, { 'content-type': 'application/json' });
      res.end(r.payload);
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  closers.push(() => new Promise((resolve) => server.close(resolve)));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('주소를 읽지 못했다');
  return `http://127.0.0.1:${address.port}`;
}

/** 진짜 원천 클라이언트 그대로이고, 항목을 읽은 뒤에 끼어들 틈만 있다 */
class LinkedSource extends HttpProductSettlementSource {
  constructor(
    url: string,
    private readonly link: Link,
  ) {
    super(url, TOKEN);
  }
  override async listUnsettledItems(through: string) {
    const items = await super.listUnsettledItems(through);
    await this.link.afterItems?.();
    return items;
  }
}

const settlementsOn = (store: MemorySettlementStore | DrizzleSettlementStore, coreUrl: string, clock: Clock, link: Link) =>
  new Settlements({
    store,
    payments: new MemorySettlementPaymentSource(),
    products: new LinkedSource(coreUrl, link),
    eventCommission: { rateBp: async () => 1000 },
    approvals: noApprovals,
    saleSuspensions: noSaleSuspensions,
    gateways: [new ManualPortonePayoutGateway(), new UnavailableTossPayoutGateway()],
    reauth: new MemoryReauthVerifier(),
    clock,
  });

async function memoryWorld(): Promise<World> {
  const clock = fakeClock({ now: BEFORE });
  const merch = new MemoryMerchOrderStore();
  const core = await createService({ name: 'core-svc', module: CoreAppModule.register({ memory: true, shop: { merch } }), env: { PEAKET_ENV: 'ci' }, clock, logDestination: quiet(), adminAuthz: new FakeIdentity() });
  closers.push(() => core.close());
  const link: Link = { down: undefined, afterItems: undefined };
  const url = await front(core, link);
  const store = new MemorySettlementStore();
  return {
    clock,
    link,
    store,
    otherStore: store,
    settlements: settlementsOn(store, url, clock, link),
    otherPod: settlementsOn(store, url, clock, link),
    refund: async (orderId, itemIds, amount, at = new Date(clock.now())) => {
      merch.refunds.push({ refundId: randomUUID(), orderId, itemIds, amount, refundedAt: at });
    },
    insert: (order, items) => merch.insertOrder(order, items),
    patch: async (itemId, p) => {
      merch.items.set(itemId, { ...merch.items.get(itemId)!, ...p });
    },
    confirmPurchase: async (orderId, at) => {
      merch.orders.set(orderId, { ...merch.orders.get(orderId)!, purchaseConfirmedAt: at });
    },
    core: (url, headers = {}) => core.http.inject({ method: 'GET', url, headers }),
    mark: async (headers, payload) => (await core.http.inject({ method: 'POST', url: '/internal/v1/shop/product-settlement-marks', headers, payload })).statusCode,
  };
}

async function postgresWorld(): Promise<World> {
  pgc = await startPostgres();
  const root = createDatabase({ url: pgc.url, max: 1, applicationName: 'merch-money-root' });
  await root.pool.query('create database payment_money');
  await root.close();
  const payUrl = new URL(pgc.url);
  payUrl.pathname = '/payment_money';
  await migratePayment(payUrl.toString());
  await migrateCore(pgc.url);
  const pay = createDatabase({ url: payUrl.toString(), profile: 'general', max: 4, applicationName: 'merch-money-pay' });
  const writes = failingWrites(pay);
  const pay2 = createDatabase({ url: payUrl.toString(), profile: 'general', max: 4, applicationName: 'merch-money-pay-2' });
  const admin = createDatabase({ url: pgc.url, max: 4, applicationName: 'merch-money-admin' });
  // 정산서 사건의 ID는 시험 시계의 때를 담는다. 세 주를 덮는 파티션을 만든다
  await ensureOutboxPartitions(pay, fakeClock({ now: BEFORE }), { daysAhead: 40 });
  await ensureOutboxPartitions(admin, systemClock);
  const app = await loginFor(admin, pgc, 'core_app_login', 'core_app', 6);
  const partner = await loginFor(admin, pgc, 'core_partner_login', 'core_partner', 2);
  closers.push(() => Promise.all([pay.close(), pay2.close(), app.close(), partner.close(), admin.close()]));

  let recording: { text: string; values: unknown[] }[] | undefined;
  app.pool.on('connect', (client) => {
    const send = client.query.bind(client) as (...a: unknown[]) => unknown;
    // type-escape: pg의 query는 겹쳐 적은 꼴이 많아 감싼 함수의 타입을 맞출 수 없다(search-bat166 ①과 같은 꼴, 진짜 query를 그대로 부른다) FEAT-partner-merch-money-2026-12-23
    (client as unknown as { query: unknown }).query = (...a: unknown[]) => {
      const first = a[0] as string | { text?: string; values?: unknown[] };
      const text = typeof first === 'string' ? first : (first.text ?? '');
      const values = typeof first === 'string' ? a[1] : (first.values ?? a[1]);
      if (/merch_order/.test(text)) recording?.push({ text, values: Array.isArray(values) ? values : [] });
      return send(...a);
    };
  });

  const clock = fakeClock({ now: BEFORE });
  const core = await createService({
    name: 'core-svc',
    module: CoreAppModule.register({ database: app, notifyDatabase: app, partnerDatabase: partner, media: testMedia(), shop: { stock: new MemoryMerchStock(), payments: new MemoryMerchPayments(), held: new MemoryHeldTickets() } }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: quiet(),
    adminAuthz: new FakeIdentity(),
  });
  closers.push(() => core.close());
  const seed = new DrizzleMerchOrderStore(admin);
  const link: Link = { down: undefined, afterItems: undefined };
  const url = await front(core, link);
  const store = new DrizzleSettlementStore(pay, clock);
  const otherStore = new DrizzleSettlementStore(pay2, clock);
  return {
    clock,
    admin,
    writes,
    link,
    store,
    otherStore,
    settlements: settlementsOn(store, url, clock, link),
    otherPod: settlementsOn(otherStore, url, clock, link),
    refund: async (orderId, itemIds, amount, at = new Date(clock.now())) => {
      await admin.pool.query("insert into merch_refund (id, order_id, item_ids, amount, reason, status, kind, created_at, updated_at) values ($1, $2, $3::uuid[], $4, 'RETURN', 'CANCELLED', 'RETURN', $5, $5)", [randomUUID(), orderId, itemIds, amount, at]);
    },
    insert: (order, items) => seed.insertOrder(order, items),
    patch: async (itemId, p) => {
      const names = Object.keys(p) as (keyof ItemPatch)[];
      await admin.pool.query(`update merch_order_item set ${names.map((n, i) => `${COLUMN[n]} = $${i + 2}`).join(', ')} where id = $1`, [itemId, ...names.map((n) => p[n])]);
    },
    confirmPurchase: async (orderId, at) => {
      await admin.pool.query('update merch_order set purchase_confirmed_at = $2 where id = $1', [orderId, at]);
    },
    core: (url, headers = {}) => core.http.inject({ method: 'GET', url, headers }),
    mark: async (headers, payload) => (await core.http.inject({ method: 'POST', url: '/internal/v1/shop/product-settlement-marks', headers, payload })).statusCode,
    queriesDuring: async (work) => {
      const mine: { text: string; values: unknown[] }[] = [];
      recording = mine;
      try {
        await work();
      } finally {
        recording = undefined;
      }
      return mine;
    },
  };
}

afterAll(async () => {
  for (const close of closers.reverse()) await close();
  pgc?.stop();
  vi.unstubAllEnvs();
});

const FEE = 3_000;
const orderOf = (promoterId: string, over: Partial<MerchOrderRecord> = {}): MerchOrderRecord => ({
  orderId: randomUUID(),
  promoterId,
  eventId: null,
  buyerName: null,
  buyerPhone: null,
  status: 'PAID',
  pg: 'TOSS',
  pgStore: 'STANDARD',
  shippingFee: FEE,
  purchaseConfirmedAt: null,
  orderedAt: noon('2026-10-20'),
  ...over,
});
const itemOf = (order: MerchOrderRecord, over: Partial<MerchOrderItemRecord> = {}): MerchOrderItemRecord => ({
  itemId: randomUUID(),
  orderId: order.orderId,
  promoterId: order.promoterId,
  eventId: order.eventId,
  productId: randomUUID(),
  productName: '응원봉',
  quantity: 1,
  unitAmount: 10_000,
  commissionRateBp: 1000,
  status: 'READY',
  fulfillment: 'DELIVERY',
  seatLabel: null,
  shippedAt: null,
  deliveredAt: null,
  pickedUpAt: null,
  returnRequestedAt: null,
  returnResolvedAt: null,
  refundedAmount: 0,
  eventEndsAt: null,
  ticketLinked: false,
  ...over,
});

describe.each([
  ['메모리', memoryWorld],
  ['PostgreSQL', postgresWorld],
])('상품 정산 끝에서 끝(%s)', (kind, open) => {
  let w: World;
  beforeAll(async () => {
    vi.stubEnv('PEAKET_INTERNAL_TOKEN', TOKEN);
    w = await open();
  }, 240_000);

  const awaiting = async (promoterId: string) => (await w.settlements.listProduct(promoterId, { limit: 20 })).awaitingSettlementAmount;
  const calculate = async (n: WeekNo) => {
    await w.settlements.calculateProduct({ periodStart: WEEKS[n].from, periodEnd: WEEKS[n].to });
  };
  /** 그 판매자의 정산서: 주의 첫날 → 판매 대금 */
  const gross = async (promoterId: string): Promise<Record<string, number>> =>
    Object.fromEntries((await w.settlements.listProduct(promoterId, { limit: 20 })).items.map((s) => [s.periodStart ?? '', s.grossAmount]));
  const sum = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0);
  const at = (t: number) => w.clock.advance(t - w.clock.now());

  /** 받은 날이 지난 품목은 받은 것으로 바꾼다. 아직 받지 않은 품목의 날짜를 core가 미리 알지 못하게 한다 */
  const arrivals: { itemId: string; at: Date }[] = [];
  const arrive = async () => {
    for (const a of arrivals.splice(0)) {
      if (a.at.getTime() <= w.clock.now()) await w.patch(a.itemId, { status: 'DELIVERED', shippedAt: new Date(a.at.getTime() - DAY), deliveredAt: a.at });
      else arrivals.push(a);
    }
  };
  /** 세 주가 모두 지났다 */
  const allArrive = async () => {
    at(Math.max(w.clock.now(), calcAt(2)));
    await arrive();
  };
  /** 품목마다 정산되는 주가 정해진 주문. 금액은 차례대로 10,001·20,002·30,003원이라 합만 보아도 어느 품목이 들었는지 안다 */
  const orderInWeeks = async (weeks: readonly WeekNo[]) => {
    const promoterId = randomUUID();
    const order = orderOf(promoterId);
    const items = weeks.map((_, i) => itemOf(order, { unitAmount: 10_001 * (i + 1) }));
    await w.insert(order, items);
    items.forEach((it, i) => arrivals.push({ itemId: it.itemId, at: deliveredFor(weeks[i]!) }));
    return { promoterId, order, items, weeks };
  };
  type Order = Awaited<ReturnType<typeof orderInWeeks>>;
  /** 품목값만 주마다 더한 것. 배송비가 어느 주에 들었는지는 정하지 않고, 남는 금액이 배송비 하나인지 본다 */
  const itemsByWeek = (o: Order) => {
    const out: Record<string, number> = {};
    o.items.forEach((it, i) => {
      const week = WEEKS[o.weeks[i]!].from;
      out[week] = (out[week] ?? 0) + it.unitAmount;
    });
    return out;
  };
  const extras = async (o: Order) => {
    const goods = itemsByWeek(o);
    const seen = await gross(o.promoterId);
    return Object.keys({ ...goods, ...seen })
      .map((week) => (seen[week] ?? 0) - (goods[week] ?? 0))
      .filter((x) => x !== 0);
  };

  test('MV-07 ① 세 품목이 세 주에 걸치는 모든 차례(27가지)에서 배송비가 정산서 전체에 정확히 한 번 든다', async () => {
    // 받은 날이 차례로 알려지는 것을 보려고 시계를 앞에서부터 움직인다. 나머지 시험은 세 주가 모두 지난 때(allArrive)다
    const all: Order[] = [];
    for (const a of [0, 1, 2] as const) for (const b of [0, 1, 2] as const) for (const c of [0, 1, 2] as const) all.push(await orderInWeeks([a, b, c]));
    for (const n of [0, 1, 2] as const) {
      at(calcAt(n));
      await arrive();
      await calculate(n);
    }
    const wrong: unknown[] = [];
    for (const o of all) {
      const extra = await extras(o);
      if (JSON.stringify(extra) !== JSON.stringify([FEE])) wrong.push({ 정산되는주: o.weeks.map((x) => x + 1), 배송비: extra });
    }
    expect(all).toHaveLength(27);
    expect(wrong).toEqual([]);
  });

  test('MV-07 ② 재현: 뒤 품목이 먼저 정산된 다음 앞 품목을 받으면 앞 품목의 정산서에 배송비가 또 들지 않는다', async () => {
    const o = await orderInWeeks([2, 0]);
    await allArrive();
    const first = o.items[0]!;
    // 앞 품목은 첫 계산 때 아직 받지 않았다
    await w.patch(first.itemId, { status: 'READY', shippedAt: null, deliveredAt: null });
    await calculate(0);
    expect(await gross(o.promoterId)).toEqual({ [WEEKS[0].from]: 20_002 + FEE });
    await w.patch(first.itemId, { status: 'DELIVERED', shippedAt: deliveredFor(2), deliveredAt: deliveredFor(2) });
    await calculate(2);
    expect(await gross(o.promoterId)).toEqual({ [WEEKS[0].from]: 20_002 + FEE, [WEEKS[2].from]: 10_001 });
  });

  test('MV-07 ③ 앞 주의 계산이 빠진 채 뒤 주를 계산하면 앞 주의 품목도 그 정산서에 들고, 배송비는 한 번이다', async () => {
    const all: Order[] = [];
    for (const weeks of [[0, 1], [1, 0], [0, 2], [2, 0], [2, 1], [1, 2]] as const) all.push(await orderInWeeks(weeks));
    await allArrive();
    for (const n of [2, 0, 1] as const) await calculate(n);
    // 마지막 주를 먼저 계산했다. 남은 품목이 없어 앞 주의 정산서는 생기지 않는다(ADR-0538 결정 1)
    for (const o of all) expect(await gross(o.promoterId), `정산되는 주 ${o.weeks.map((x) => x + 1).join(', ')}`).toEqual({ [WEEKS[2].from]: 30_003 + FEE });
  });

  test('MV-07 ④ 품목 하나의 주문과 모든 품목이 같은 주인 주문은 정산서의 모든 금액이 지금과 같다', async () => {
    // 수수료율 1050bp와 끝이 9인 금액: 배송비의 수수료를 따로 내림하면 1원이 달라진다. 9,999 + 2,999 = 12,998 → 1,364
    const settle = async (units: readonly number[]) => {
      const promoterId = randomUUID();
      const order = orderOf(promoterId, { shippingFee: 2_999 });
      await w.insert(order, units.map((unitAmount) => itemOf(order, { unitAmount, commissionRateBp: 1050, status: 'DELIVERED', shippedAt: deliveredFor(0), deliveredAt: deliveredFor(0) })));
      await calculate(0);
      const { items } = await w.settlements.listProduct(promoterId, { limit: 20 });
      return items.map((s) => [s.grossAmount, s.refundAmount, s.commissionAmount, s.commissionVat, s.payoutAmount]);
    };
    expect(await settle([9_999])).toEqual([[12_998, 0, 1_364, 136, 11_498]]);
    // 9,999 + 2,999 → 1,364, 9,999 → 1,049
    expect(await settle([9_999, 9_999])).toEqual([[22_997, 0, 2_413, 241, 20_343]]);
  });

  test('MV-07 ⑤ 수수료율이 다른 품목이 함께 정산되면 지금 배송비를 싣는 품목(주문의 첫 품목)이 싣는다. 품목 ID나 기준일의 차례로 바뀌지 않는다', async () => {
    const seen: Record<string, number[][]> = {};
    for (const [name, firstIsLow, firstDueLater] of [['첫 품목의 ID가 뒤', false, 0], ['첫 품목의 ID가 앞', true, 0], ['첫 품목의 기준일이 하루 뒤', true, 1]] as const) {
      const order = orderOf(randomUUID());
      const [low, high] = [randomUUID(), randomUUID()].sort() as [string, string];
      const arrived = (days: number) => ({ status: 'DELIVERED', shippedAt: deliveredFor(0), deliveredAt: new Date(deliveredFor(0).getTime() + days * DAY) }) as const;
      await w.insert(order, [
        itemOf(order, { itemId: firstIsLow ? low : high, commissionRateBp: 1000, ...arrived(firstDueLater) }),
        itemOf(order, { itemId: firstIsLow ? high : low, commissionRateBp: 2000, ...arrived(0) }),
      ]);
      await calculate(0);
      seen[name] = (await w.settlements.listProduct(order.promoterId, { limit: 20 })).items.map((s) => [s.grossAmount, s.commissionAmount, s.commissionVat, s.payoutAmount]);
    }
    // 13,000원의 10% + 10,000원의 20%. 둘째 품목이 실으면 3,600원이 된다
    const now = [[23_000, 3_300, 330, 19_370]];
    expect(seen).toEqual({ '첫 품목의 ID가 뒤': now, '첫 품목의 ID가 앞': now, '첫 품목의 기준일이 하루 뒤': now });
  });

  // 메모리 저장소에는 따로 실패할 문장이 없다. 실제 PostgreSQL에서만 본다
  if (kind === 'PostgreSQL')
    test('MV-07 ⑥ 정산서를 쓰다가 어느 쓰기가 실패해도, 다시 계산하면 배송비는 정확히 한 번이다', async () => {
      // 앞 시험이 남긴 품목을 먼저 정산해, 세는 쓰기가 이 주문의 것만이게 한다
      for (const n of [0, 1] as const) await calculate(n);
      const failed: string[] = [];
      const wrong: unknown[] = [];
      for (let n = 1; ; n += 1) {
        expect(n, '실패시킬 쓰기가 끝나지 않는다').toBeLessThan(50);
        const o = await orderInWeeks([0, 1]);
        await allArrive();
        const { hit } = await w.writes!.during(n, () => calculate(0));
        for (const week of [0, 1] as const) await calculate(week);
        const result = [sum(await gross(o.promoterId)), await awaiting(o.promoterId)];
        if (JSON.stringify(result) !== JSON.stringify([30_003 + FEE, 0])) wrong.push({ 실패한쓰기: hit, 합과대기: result });
        if (hit === undefined) break;
        failed.push(hit);
      }
      expect(failed.length, '실패가 한 번도 걸리지 않았다').toBeGreaterThan(0);
      expect(wrong).toEqual([]);
    });

  test('MV-08 ① 배송비를 싣고 정산된 품목이 나중에 환급돼도, 남은 품목이 배송비를 다시 받지 않는다', async () => {
    const o = await orderInWeeks([2, 0]);
    await allArrive();
    await w.patch(o.items[0]!.itemId, { status: 'READY', shippedAt: null, deliveredAt: null });
    await calculate(0);
    expect(await gross(o.promoterId)).toEqual({ [WEEKS[0].from]: 20_002 + FEE });
    await w.patch(o.items[1]!.itemId, { status: 'REFUNDED', refundedAmount: 20_002 });
    // 이미 받은 배송비는 대기 금액에도 다시 더하지 않는다(MV-03). 남은 품목은 아직 받은 날이 없다
    expect(await awaiting(o.promoterId)).toBe(10_001);
    await w.patch(o.items[0]!.itemId, { status: 'DELIVERED', shippedAt: deliveredFor(2), deliveredAt: deliveredFor(2) });
    expect(await awaiting(o.promoterId)).toBe(10_001);
    await calculate(2);
    expect(await gross(o.promoterId)).toEqual({ [WEEKS[0].from]: 20_002 + FEE, [WEEKS[2].from]: 10_001 });
    expect(await awaiting(o.promoterId)).toBe(0);
  });

  test('MV-08 ② 정산 전에 한 품목이 취소·환급되면 남은 품목이 배송비를 싣는다. 어느 쪽이 빠져도, 언제 빠져도 같다', async () => {
    const seen: Record<string, number> = {};
    for (const status of ['CANCELLED', 'REFUNDED'] as const)
      for (const gone of [0, 1] as const) {
        const o = await orderInWeeks([0, 1]);
        await allArrive();
        await w.patch(o.items[gone]!.itemId, { status, refundedAmount: o.items[gone]!.unitAmount });
        for (const n of [0, 1] as const) await calculate(n);
        seen[`${status} ${gone + 1}번 품목`] = sum(await gross(o.promoterId));
      }
    expect(seen).toEqual({ 'CANCELLED 1번 품목': 20_002 + FEE, 'CANCELLED 2번 품목': 10_001 + FEE, 'REFUNDED 1번 품목': 20_002 + FEE, 'REFUNDED 2번 품목': 10_001 + FEE });

    // 첫 주를 계산한 뒤, 다음 주에 정산될 품목이 환급된다. 먼저 정산된 품목이 배송비를 이미 실었어야 한다
    const later = await orderInWeeks([1, 0]);
    await allArrive();
    await calculate(0);
    await w.patch(later.items[0]!.itemId, { status: 'REFUNDED', refundedAmount: 10_001 });
    await calculate(1);
    expect(await gross(later.promoterId)).toEqual({ [WEEKS[0].from]: 20_002 + FEE });

    // 첫 주 계산이 실패해 둘째 주 정산서가 두 품목을 모두 실었다. 그 뒤 환급은 이미 만든 정산서를 바꾸지 않는다
    const failed = await orderInWeeks([0, 1]);
    await allArrive();
    await calculate(1);
    await w.patch(failed.items[0]!.itemId, { status: 'REFUNDED', refundedAmount: 10_001 });
    await calculate(0);
    expect(await gross(failed.promoterId)).toEqual({ [WEEKS[1].from]: 30_003 + FEE });
  });

  test('MV-08 ③ 반품을 다투는 동안 다른 품목이 배송비를 실었으면, 반품 거절로 돌아온 품목이 다시 싣지 않는다', async () => {
    const o = await orderInWeeks([0, 1]);
    await allArrive();
    await w.patch(o.items[0]!.itemId, { status: 'DISPUTED', returnRequestedAt: noon('2026-11-02') });
    for (const n of [0, 1] as const) await calculate(n);
    expect(await gross(o.promoterId)).toEqual({ [WEEKS[1].from]: 20_002 + FEE });
    await w.patch(o.items[0]!.itemId, { status: 'DELIVERED', returnResolvedAt: noon('2026-11-18') });
    expect(await awaiting(o.promoterId)).toBe(10_001);
    // 거절이 확정된 날(셋째 주)을 기준일로 보든 처음 기준일(첫 주)을 그대로 두든 한 번만 정산된다
    for (const n of [0, 2] as const) await calculate(n);
    expect(sum(await gross(o.promoterId))).toBe(10_001 + 20_002 + FEE);
    expect(await awaiting(o.promoterId)).toBe(0);
  });

  test('MV-01 정산 대기는 결제된 주문의 (단가 × 수량 − 환급)에 배송비를 주문마다 한 번 더한, 수수료를 빼기 전 금액이다', async () => {
    const promoterId = randomUUID();
    expect(await awaiting(promoterId)).toBe(0);
    const two = orderOf(promoterId);
    await w.insert(two, [itemOf(two, { unitAmount: 10_000, quantity: 2 }), itemOf(two, { unitAmount: 7_000, refundedAmount: 1_500 })]);
    expect(await awaiting(promoterId)).toBe(20_000 + 5_500 + FEE);
    const escrow = orderOf(promoterId, { pgStore: 'ESCROW', shippingFee: 4_000 });
    const pickup = orderOf(promoterId, { shippingFee: 0, pg: 'PORTONE' });
    await w.insert(escrow, [itemOf(escrow, { unitAmount: 1_000 })]);
    await w.insert(pickup, [itemOf(pickup, { unitAmount: 500, quantity: 3, fulfillment: 'PICKUP' }), itemOf(pickup, { unitAmount: 100, fulfillment: 'WALLET', ticketLinked: true, eventEndsAt: noon('2027-02-06') })]);
    expect(await awaiting(promoterId)).toBe(28_500 + 5_000 + 1_600);
  });

  test('MV-02 MV-03 ① 배송 전·확정 전·기준일이 지난 품목은 들고, 취소·환급·반품 처리 중인 품목과 결제되지 않은 주문은 그 배송비와 함께 빠진다', async () => {
    const seen: Record<string, number | null> = {};
    for (const status of ['READY', 'SHIPPED', 'DELIVERED', 'PICKED_UP', 'LOCKED', 'CANCELLED', 'REFUNDED', 'RETURN_REQUESTED', 'RETURN_RECEIVED', 'DISPUTED'] as const) {
      const order = orderOf(randomUUID());
      const done = ['CANCELLED', 'REFUNDED'].includes(status);
      await w.insert(order, [itemOf(order, { status, refundedAmount: done ? 10_000 : 0, ...(status === 'READY' ? {} : { shippedAt: noon('2026-10-21') }), ...(status === 'READY' || status === 'SHIPPED' ? {} : { deliveredAt: noon('2026-10-22') }) })]);
      seen[status] = await awaiting(order.promoterId);
    }
    for (const status of ['CREATED', 'AWAITING_DEPOSIT', 'EXPIRED', 'FAILED'] as const) {
      const order = orderOf(randomUUID(), { status });
      await w.insert(order, [itemOf(order)]);
      seen[`주문 ${status}`] = await awaiting(order.promoterId);
    }
    expect(seen).toEqual({
      READY: 13_000, SHIPPED: 13_000, DELIVERED: 13_000, PICKED_UP: 13_000, LOCKED: 13_000, CANCELLED: 0, REFUNDED: 0, RETURN_REQUESTED: 0, RETURN_RECEIVED: 0, DISPUTED: 0,
      '주문 CREATED': 0, '주문 AWAITING_DEPOSIT': 0, '주문 EXPIRED': 0, '주문 FAILED': 0,
    });
    // 한 품목이 반품 중이어도 남은 품목이 있으면 배송비는 남는다. 거절로 돌아오면 다시 든다
    const order = orderOf(randomUUID());
    const items = [itemOf(order), itemOf(order, { unitAmount: 5_000 })];
    await w.insert(order, items);
    await w.patch(items[0]!.itemId, { status: 'DISPUTED' });
    expect(await awaiting(order.promoterId)).toBe(8_000);
    await w.patch(items[0]!.itemId, { status: 'DELIVERED' });
    expect(await awaiting(order.promoterId)).toBe(18_000);
  });

  test('MV-02 MV-03 ② 정산서에 든 품목과 배송비만 빠진다. 아직 계산하지 않은 주의 품목은 남는다', async () => {
    const o = await orderInWeeks([0, 1, 2]);
    await allArrive();
    expect(await awaiting(o.promoterId)).toBe(60_006 + FEE);
    // 첫 주는 계산하지 못했다. 둘째 주 정산서가 첫 주의 품목까지 싣고, 셋째 주의 품목만 남는다
    await calculate(1);
    expect(await awaiting(o.promoterId)).toBe(30_003);
    expect(await awaiting(o.promoterId)).toBe(60_006 + FEE - (await gross(o.promoterId))[WEEKS[1].from]!);
    await calculate(2);
    expect(await awaiting(o.promoterId)).toBe(60_006 + FEE - sum(await gross(o.promoterId)));
    await calculate(0);
    expect(sum(await gross(o.promoterId))).toBe(60_006 + FEE);
    expect(await awaiting(o.promoterId)).toBe(0);
  });

  test('MV-03 ③ 기준일 규칙의 다섯 갈래 모두, 정산서에 들면 대기에서 빠지고 들기 전에는 남는다', async () => {
    const due = noon(WEEKS[1].due);
    const back = (days: number) => new Date(due.getTime() - days * DAY);
    const seen: Record<string, (number | null)[]> = {};
    for (const [name, orderOver, itemOver, confirmed] of [
      ['택배(받음)', {}, { status: 'DELIVERED', shippedAt: back(9), deliveredAt: back(8) }, undefined],
      ['택배(배송 완료 기록 없음)', {}, { status: 'SHIPPED', shippedAt: back(15) }, undefined],
      ['택배 에스크로', { pgStore: 'ESCROW' }, { status: 'DELIVERED', shippedAt: back(4), deliveredAt: back(3) }, due],
      ['현장 수령', {}, { status: 'PICKED_UP', fulfillment: 'PICKUP', pickedUpAt: back(8) }, undefined],
      ['티켓 연동 부가 상품', {}, { fulfillment: 'WALLET', ticketLinked: true, eventEndsAt: back(1) }, undefined],
    ] as const) {
      const order = orderOf(randomUUID(), orderOver);
      const item = itemOf(order, itemOver);
      await w.insert(order, [item]);
      if (confirmed) await w.confirmPurchase(order.orderId, confirmed);
      const before = await awaiting(order.promoterId);
      await calculate(1);
      seen[name] = [before, (await gross(order.promoterId))[WEEKS[1].from] ?? 0, await awaiting(order.promoterId)];
    }
    const settled = [13_000, 13_000, 0];
    expect(seen).toEqual({ '택배(받음)': settled, '택배(배송 완료 기록 없음)': settled, '택배 에스크로': settled, '현장 수령': settled, '티켓 연동 부가 상품': settled });
  });

  test('MV-03 ④ 정산서에 든 품목은 그 뒤 날짜나 상태가 바뀌어도 대기에 다시 들지 않는다', async () => {
    const order = orderOf(randomUUID());
    const item = itemOf(order, { status: 'SHIPPED', shippedAt: new Date(noon(WEEKS[0].due).getTime() - 15 * DAY) });
    await w.insert(order, [item]);
    await calculate(0);
    expect([await gross(order.promoterId), await awaiting(order.promoterId)]).toEqual([{ [WEEKS[0].from]: 13_000 }, 0]);
    // 배송 완료 기록이 늦게 들어와 기준일이 앞날로 옮겨졌다
    await w.patch(item.itemId, { status: 'DELIVERED', deliveredAt: new Date(w.clock.now()) });
    expect(await awaiting(order.promoterId)).toBe(0);
    await w.patch(item.itemId, { status: 'RETURN_REQUESTED', returnRequestedAt: new Date(w.clock.now()) });
    expect(await awaiting(order.promoterId)).toBe(0);
    await w.patch(item.itemId, { status: 'DELIVERED' });
    expect(await awaiting(order.promoterId)).toBe(0);
  });

  /** 배송 완료 기록 없이 첫 주에 정산된 품목. 그 뒤 완료 기록이 들어오면 기준일이 셋째 주로 옮겨진다 */
  const settledThenDelivered = async (more: (order: MerchOrderRecord) => MerchOrderItemRecord[] = () => []) => {
    const order = orderOf(randomUUID());
    const moved = itemOf(order, { status: 'SHIPPED', shippedAt: new Date(noon(WEEKS[0].due).getTime() - 15 * DAY) });
    await w.insert(order, [moved, ...more(order)]);
    await calculate(0);
    expect(await gross(order.promoterId)).toEqual({ [WEEKS[0].from]: 10_000 + FEE });
    await w.patch(moved.itemId, { status: 'DELIVERED', deliveredAt: deliveredFor(2) });
    return order;
  };

  test('MV-17 ① 정산된 품목의 기준일이 다른 품목이 있는 주로 옮겨지면, 그 주 정산서에는 다른 품목만 든다. 같은 주를 다시 계산해도 같다', async () => {
    const due = { status: 'DELIVERED', shippedAt: deliveredFor(2), deliveredAt: deliveredFor(2) } as const;
    const order = await settledThenDelivered((o) => [itemOf(o, { ...due, unitAmount: 500 })]);
    const another = orderOf(order.promoterId);
    await w.insert(another, [itemOf(another, { ...due, unitAmount: 70 })]);
    const once = { [WEEKS[0].from]: 10_000 + FEE, [WEEKS[2].from]: 500 + 70 + FEE };
    for (const n of [2, 0, 1, 2] as const) {
      await calculate(n);
      expect(await gross(order.promoterId), `${n + 1}번째 주를 계산한 뒤`).toEqual(once);
    }
    expect(await awaiting(order.promoterId)).toBe(0);
  });

  test('MV-17 ② 옮겨진 주에 다른 품목이 없으면 그 주의 정산서를 만들지 않는다. 같은 주를 다시 계산해도 같다', async () => {
    const order = await settledThenDelivered();
    for (const n of [2, 0, 1, 2] as const) {
      await calculate(n);
      expect(await gross(order.promoterId), `${n + 1}번째 주를 계산한 뒤`).toEqual({ [WEEKS[0].from]: 10_000 + FEE });
    }
  });

  test('MV-17 ③ 판매 뒤의 환급은 지금처럼 그 품목의 정산서에서 빼고, 먼저 정산된 품목이 있는 주문도 같다', async () => {
    const order = orderOf(randomUUID());
    const arrived = (n: WeekNo) => ({ status: 'DELIVERED', shippedAt: deliveredFor(n), deliveredAt: deliveredFor(n) }) as const;
    const first = itemOf(order, { ...arrived(0), unitAmount: 1_000 });
    await w.insert(order, [first, itemOf(order, { ...arrived(1), quantity: 2, refundedAmount: 4_000 })]);
    for (const n of [0, 1] as const) await calculate(n);
    const lines = async () => (await w.settlements.listProduct(order.promoterId, { limit: 20 })).items.map((s) => [s.periodStart, s.grossAmount, s.refundAmount, s.commissionAmount, s.commissionVat, s.payoutAmount]).sort();
    const settled = [
      [WEEKS[0].from, 4_000, 0, 400, 40, 3_560],
      [WEEKS[1].from, 20_000, 4_000, 1_600, 160, 14_240],
    ];
    expect(await lines()).toEqual(settled);
    // 정산이 끝난 뒤 환급된 품목은 이미 낸 정산서를 바꾸지도, 새 정산서에 들지도 않는다
    await w.patch(first.itemId, { status: 'REFUNDED', refundedAmount: 1_000 });
    for (const n of [0, 1, 2] as const) await calculate(n);
    expect(await lines()).toEqual(settled);
  });

  test('[ASVS v5.0.0-8.2.2] MV-04 ① 판매자마다 제 금액만 세고, 남의 정산서가 내 배송비나 금액을 줄이지 않는다', async () => {
    const [mine, other] = [await orderInWeeks([0]), await orderInWeeks([0])];
    const waiting = orderOf(mine.promoterId, { shippingFee: 0 });
    await w.insert(waiting, [itemOf(waiting, { unitAmount: 77 })]);
    expect([await awaiting(mine.promoterId), await awaiting(other.promoterId), await awaiting(randomUUID())]).toEqual([13_078, 13_001, 0]);
    await allArrive();
    await calculate(0);
    expect([await awaiting(mine.promoterId), await awaiting(other.promoterId)]).toEqual([77, 0]);
  });

  test('[ASVS v5.0.0-8.2.2] MV-04 ② 내부 경로는 내부 토큰이 없거나 틀리면 403이고, 판매자가 없거나 꼴이 틀리면 400이다', async () => {
    const o = await orderInWeeks([0]);
    const url = `${AWAITING_PATH}?promoterId=${o.promoterId}`;
    const token = { 'x-peaket-internal-token': TOKEN };
    expect((await w.core(url, token)).statusCode).toBe(200);
    for (const headers of [{}, { 'x-peaket-internal-token': 'wrong' }] as Record<string, string>[]) {
      const refused = await w.core(url, headers);
      expect(refused.statusCode).toBe(403);
      expect(refused.payload).not.toContain('10001');
    }
    for (const query of ['', '?promoterId=', '?promoterId=not-a-uuid']) expect((await w.core(`${AWAITING_PATH}${query}`, token)).statusCode, query).toBe(400);
  });

  /** 다음 정산 일꾼 tick까지 30분을 보내고 두 파드가 함께 훑는다. 새로 만든 미수금 수 */
  const tick = async () => {
    at(w.clock.now() + 30 * 60_000);
    const made = await Promise.all([w.settlements.recordProductRefundsAfterCalculation(), w.otherPod.recordProductRefundsAfterCalculation()]);
    return made[0].created + made[1].created;
  };
  /** 그 판매자의 미수금: [환급액, 수수료 몫, 부가세, 받을 돈]을 환급액 차례로 */
  const receivables = async (promoterId: string) =>
    (await Promise.all((await w.settlements.listReceivables({ promoterId, limit: 100 })).items.map((r) => w.store.findReceivable(r.receivableId))))
      .map((r) => [r!.refundAmount, r!.commissionShare, r!.commissionVatShare, r!.amount])
      .sort((a, b) => Number(a[0]) - Number(b[0]));
  /** 첫 주에 정산된 주문 */
  const settledOrder = async (items: readonly Partial<MerchOrderItemRecord>[], over: Partial<MerchOrderRecord> = {}) => {
    const order = orderOf(randomUUID(), over);
    const lines = items.map((i) => itemOf(order, { status: 'DELIVERED', shippedAt: deliveredFor(0), deliveredAt: deliveredFor(0), ...i }));
    await w.insert(order, lines);
    await calculate(0);
    return { order, ids: lines.map((l) => l.itemId), promoterId: order.promoterId };
  };

  test('[ASVS v5.0.0-2.3.4] J-T48 ① 계산 뒤 전액 환급은 정산서가 준 돈과 같은 미수금이 되고, 두 파드가 겹쳐 여러 번 훑어도 한 번이다', async () => {
    const { order, ids, promoterId } = await settledOrder([{}]);
    const [statement] = (await w.settlements.listProduct(promoterId, { limit: 20 })).items;
    await w.patch(ids[0]!, { status: 'REFUNDED', refundedAmount: 10_000 });
    await w.refund(order.orderId, ids, 10_000 + FEE);
    expect(await tick()).toBe(2);
    expect([await tick(), await tick()]).toEqual([0, 0]);
    // 배송비 3,000 − 300 − 30, 항목 10,000 − 1,000 − 100. 합 11,570은 지급액 13,000 − 1,300 − 130과 같다
    expect(await receivables(promoterId)).toEqual([[3_000, 300, 30, 2_670], [10_000, 1_000, 100, 8_900]]);
    expect(statement!.payoutAmount).toBe(11_570);
    for (const r of (await w.settlements.listReceivables({ promoterId, limit: 100 })).items) expect(r).toMatchObject({ cause: 'REFUND_AFTER_PAYOUT', pg: 'TOSS', eventId: null, status: 'OPEN', remaining: r.amount });
    expect(await awaiting(promoterId)).toBe(0);
    // 정산서는 고치지 않는다
    expect((await w.settlements.listProduct(promoterId, { limit: 20 })).items).toEqual([statement]);
  });

  test('J-T48 ② 수량 일부 환급이 이어지면 늘어난 몫만 더한다', async () => {
    const { order, ids, promoterId } = await settledOrder([{ quantity: 3 }]);
    await w.refund(order.orderId, ids, 10_000);
    expect(await tick()).toBe(1);
    await w.refund(order.orderId, ids, 5_000);
    expect([await tick(), await tick()]).toEqual([1, 0]);
    expect(await receivables(promoterId)).toEqual([[5_000, 500, 50, 4_450], [10_000, 1_000, 100, 8_900]]);
  });

  test('J-T48 ③ 계산 전 환급은 정산서의 환급에만, 계산 뒤 환급은 미수금에만 든다', async () => {
    const order = orderOf(randomUUID());
    const item = itemOf(order, { quantity: 3, status: 'DELIVERED', shippedAt: deliveredFor(0), deliveredAt: deliveredFor(0) });
    await w.insert(order, [item]);
    await w.refund(order.orderId, [item.itemId], 10_000);
    expect(await tick()).toBe(0);
    expect(await awaiting(order.promoterId)).toBe(20_000 + FEE);
    await calculate(0);
    expect((await w.settlements.listProduct(order.promoterId, { limit: 20 })).items).toMatchObject([{ grossAmount: 33_000, refundAmount: 10_000, commissionAmount: 2_300, payoutAmount: 20_470 }]);
    expect(await tick()).toBe(0);
    await w.refund(order.orderId, [item.itemId], 10_000);
    await tick();
    expect(await receivables(order.promoterId)).toEqual([[10_000, 1_000, 100, 8_900]]);
  });

  test('J-T48 ④ 항목이 여럿이면 항목마다의 수수료율로 나누고, 반품 배송비를 뺀 환급은 실제로 돌려준 돈까지만 잡는다', async () => {
    const lines = [{ unitAmount: 10_000, commissionRateBp: 1000 }, { unitAmount: 20_000, commissionRateBp: 2000 }];
    const all = await settledOrder(lines);
    // 상품 30,000 + 처음 배송비 3,000 − 반품 배송비 2,500
    await w.refund(all.order.orderId, all.ids, 30_500);
    const goodsOnly = await settledOrder(lines, { shippingFee: 0 });
    // 10,000 : 20,000으로 나눈다. 9,000과 18,000
    await w.refund(goodsOnly.order.orderId, goodsOnly.ids, 27_000);
    await tick();
    expect(await receivables(all.promoterId)).toEqual([[500, 50, 5, 445], [10_000, 1_000, 100, 8_900], [20_000, 4_000, 400, 15_600]]);
    expect(await receivables(goodsOnly.promoterId)).toEqual([[9_000, 900, 90, 8_010], [18_000, 3_600, 360, 14_040]]);
  });

  test('J-T48 ⑤ 배송비 환급은 배송비를 실은 정산서의 미수금이 된다. 정산하지 않은 항목의 환급은 미수금이 아니다', async () => {
    // 둘째 항목은 정산 전이다. 첫 항목을 돌려준 뒤 둘째 항목까지 취소해 배송비도 돌려줬다
    const { order, ids, promoterId } = await settledOrder([{}, { unitAmount: 7_000, commissionRateBp: 2000, status: 'READY', shippedAt: null, deliveredAt: null }]);
    await w.patch(ids[1]!, { status: 'REFUNDED', refundedAmount: 7_000 });
    await w.refund(order.orderId, [ids[1]!], 7_000 + FEE);
    await tick();
    expect(await receivables(promoterId)).toEqual([[3_000, 300, 30, 2_670]]);
  });

  test('J-T48 ⑥ 계산이 원천을 읽은 뒤 정산서를 쓰기 전에 끝난 환급을, 훑기가 먼저 지나갔어도 놓치지 않는다', async () => {
    const order = orderOf(randomUUID());
    const item = itemOf(order, { status: 'DELIVERED', shippedAt: deliveredFor(0), deliveredAt: deliveredFor(0) });
    const other = await settledOrder([{}]);
    await w.insert(order, [item]);
    w.link.afterItems = async () => {
      w.link.afterItems = undefined;
      await w.patch(item.itemId, { status: 'REFUNDED', refundedAmount: 10_000 });
      await w.refund(order.orderId, [item.itemId], 10_000 + FEE);
      // 뒤에 끝난 다른 주문의 환급이, 정산서가 아직 없는 이 환급 너머로 읽은 자리를 옮긴다
      at(w.clock.now() + 60_000);
      await w.refund(other.order.orderId, other.ids, 10_000);
      expect(await tick()).toBe(1);
    };
    await calculate(0);
    expect(await gross(order.promoterId)).toEqual({ [WEEKS[0].from]: 13_000 });
    expect(await tick()).toBe(2);
    expect(await receivables(order.promoterId)).toEqual([[3_000, 300, 30, 2_670], [10_000, 1_000, 100, 8_900]]);
  });

  test('J-T48 ⑦ 환급이 한 쪽을 넘어도 모두 훑고, 원천이 끊겼다가 돌아와도 빠지지 않는다', async () => {
    const orders = [await settledOrder([{}]), await settledOrder([{}]), await settledOrder([{}])];
    for (const o of orders) await w.refund(o.order.orderId, o.ids, 10_000, new Date(w.clock.now()));
    w.link.down = 'product-settlement-refunds';
    await expect(w.settlements.recordProductRefundsAfterCalculation()).rejects.toMatchObject({ status: 503 });
    w.link.down = undefined;
    await w.settlements.recordProductRefundsAfterCalculation(1);
    for (const o of orders) expect(await receivables(o.promoterId)).toEqual([[10_000, 1_000, 100, 8_900]]);
  });

  test('[ASVS v5.0.0-2.3.4] J-T48 ⑧ 두 파드가 서로 다른 때의 누적 환급을 보아도 합은 큰 쪽과 같다', async () => {
    for (let n = 0; n < 10; n += 1) {
      const { ids, promoterId } = await settledOrder([{}]);
      const [line] = await w.store.findProductSources(ids);
      const now = new Date(w.clock.now());
      const record = (store: World['store'], refunded: number) =>
        store.recordProductRefund({ statementId: line!.statementId, sourceId: line!.sourceId, refunded }, (s, refundAmount, cumulative) => refundReceivable(s, { receivableId: randomUUID(), sourceId: line!.sourceId, refundAmount, cumulative, commissionRateBp: 1000, now }));
      await Promise.all([record(w.store, 4_000), record(w.otherStore, 6_000), record(w.store, 6_000), record(w.otherStore, 4_000)]);
      expect((await receivables(promoterId)).reduce((sum, r) => sum + Number(r[0]), 0)).toBe(6_000);
    }
  });

  test('J-T49 ① 정산서가 있는 주에 뒤늦게 들어온 항목은 다음 주 정산서에 들고, 알린 정산서는 그대로이며, 대기에 남지 않는다', async () => {
    const { order, promoterId } = await settledOrder([{}]);
    const before = (await w.settlements.listProduct(promoterId, { limit: 20 })).items;
    const late = orderOf(promoterId);
    const item = itemOf(late, { unitAmount: 500, status: 'DELIVERED', shippedAt: deliveredFor(0), deliveredAt: deliveredFor(0) });
    await w.insert(late, [item]);
    await calculate(0);
    expect((await w.settlements.listProduct(promoterId, { limit: 20 })).items).toEqual(before);
    expect(await awaiting(promoterId)).toBe(500 + FEE);
    for (const n of [1, 1, 2] as const) await calculate(n);
    expect(await gross(promoterId)).toEqual({ [WEEKS[0].from]: 13_000, [WEEKS[1].from]: 500 + FEE });
    expect(await awaiting(promoterId)).toBe(0);
    expect(order.promoterId).toBe(late.promoterId);
  });

  test('J-T49 ② 반품 거절로 돌아온 항목은 거절 확정일이 든 주의 정산서에 든다', async () => {
    const { promoterId, ids } = await settledOrder([{}, { unitAmount: 20_000, status: 'DISPUTED', returnRequestedAt: noon('2026-11-02') }]);
    await w.patch(ids[1]!, { status: 'DELIVERED', returnResolvedAt: noon(WEEKS[2].due) });
    await calculate(1);
    expect(await gross(promoterId)).toEqual({ [WEEKS[0].from]: 13_000 });
    expect(await awaiting(promoterId)).toBe(20_000);
    await calculate(2);
    expect(await gross(promoterId)).toEqual({ [WEEKS[0].from]: 13_000, [WEEKS[2].from]: 20_000 });
    expect(await awaiting(promoterId)).toBe(0);
  });

  test('J-T49 ③ 두 주의 계산이 실패해도 돌아온 주의 정산서가 밀린 항목을 모두 한 번 싣는다', async () => {
    const o = await orderInWeeks([0, 1, 2]);
    await allArrive();
    w.link.down = 'product-settlement-items';
    for (const n of [0, 1] as const) await expect(calculate(n)).rejects.toMatchObject({ status: 503 });
    w.link.down = undefined;
    await Promise.allSettled([w.settlements, w.otherPod].map((s) => s.calculateProduct({ periodStart: WEEKS[2].from, periodEnd: WEEKS[2].to })));
    await calculate(2);
    expect(await gross(o.promoterId)).toEqual({ [WEEKS[2].from]: 60_006 + FEE });
    expect(await awaiting(o.promoterId)).toBe(0);
  });

  test('J-T49 ④ 실은 항목을 core에 알리지 못해도 두 번 싣지 않고, 다음 계산이 다시 알려 원천에서 빠진다', async () => {
    const listed = async () => (JSON.parse((await w.core(`/internal/v1/shop/product-settlement-items?to=${WEEKS[2].to}`, { 'x-peaket-internal-token': TOKEN })).payload) as { items: { itemId: string }[] }).items.map((i) => i.itemId);
    w.link.down = 'product-settlement-marks';
    const { ids, promoterId } = await settledOrder([{}]);
    w.link.down = undefined;
    expect(await listed()).toContain(ids[0]);
    expect(await awaiting(promoterId)).toBe(0);
    await calculate(1);
    expect(await listed()).not.toContain(ids[0]);
    expect(await gross(promoterId)).toEqual({ [WEEKS[0].from]: 13_000 });
    // 앞 판의 payment-svc가 부르는 꼴(from 있음)은 알린 항목도 그대로 준다
    const old = await w.core(`/internal/v1/shop/product-settlement-items?from=${WEEKS[0].from}&to=${WEEKS[0].to}`, { 'x-peaket-internal-token': TOKEN });
    expect((JSON.parse(old.payload) as { items: { itemId: string }[] }).items.map((i) => i.itemId)).toContain(ids[0]);
  });

  test('[ASVS v5.0.0-8.2.2] J-T49 ⑤ 새 내부 경로 둘은 내부 토큰이 없거나 틀리면 403이고, 꼴이 틀리면 400이다', async () => {
    const token = { 'x-peaket-internal-token': TOKEN };
    const refunds = `/internal/v1/shop/product-settlement-refunds?at=2026-11-01T00:00:00.000Z&refundId=${randomUUID()}&limit=10`;
    const marks = (headers: Record<string, string>, payload: object) => w.mark(headers, payload);
    const body = { statementId: randomUUID(), itemIds: [randomUUID()] };
    for (const headers of [{}, { 'x-peaket-internal-token': 'wrong' }] as Record<string, string>[]) {
      expect((await w.core(refunds, headers)).statusCode).toBe(403);
      expect(await marks(headers, body)).toBe(403);
    }
    expect([(await w.core(refunds, token)).statusCode, await marks(token, body)]).toEqual([200, 204]);
    for (const url of [refunds.replace('limit=10', 'limit=0'), refunds.replace('limit=10', 'limit=501'), refunds.replace(/at=[^&]+/, 'at=yesterday'), refunds.replace(/refundId=[^&]+/, 'refundId=1')]) expect((await w.core(url, token)).statusCode, url).toBe(400);
    for (const bad of [{}, { ...body, itemIds: [] }, { ...body, statementId: 'x' }, { ...body, extra: 1 }]) expect(await marks(token, bad)).toBe(400);
  });

  test('MV-06 ① 커서로 읽는 다음 쪽은 대기 금액을 세지 않거나(null) 첫 쪽과 같은 값을 준다', async () => {
    const o = await orderInWeeks([0, 1]);
    await allArrive();
    for (const n of [0, 1] as const) await calculate(n);
    const waiting = orderOf(o.promoterId, { shippingFee: 0 });
    await w.insert(waiting, [itemOf(waiting, { unitAmount: 77 })]);
    const first = await w.settlements.listProduct(o.promoterId, { limit: 1 });
    expect([first.items.length, first.awaitingSettlementAmount]).toEqual([1, 77]);
    const next = await w.settlements.listProduct(o.promoterId, { limit: 1, cursor: first.nextCursor! });
    expect(next.items).toHaveLength(1);
    expect([null, 77]).toContain(next.awaitingSettlementAmount);
  });

  // 메모리 저장소에는 질의가 없다. 실제 PostgreSQL에서만 본다
  if (kind === 'PostgreSQL')
    test('MV-06 ② 판매자 하나의 대기 금액을 셀 때 core가 보낸 질의는 다른 판매자의 주문 행을 읽지 않는다(실행 계획)', async () => {
      const [mine, other] = [randomUUID(), randomUUID()];
      for (let i = 0; i < 3; i += 1) {
        const order = orderOf(mine);
        await w.insert(order, [itemOf(order), itemOf(order)]);
      }
      await w.admin!.pool.query(
        `with o as (insert into merch_order (id, promoter_id, status, pg, pg_store, shipping_fee, ordered_at)
           select gen_random_uuid(), $1, 'PAID', 'TOSS', 'STANDARD', 3000, now() from generate_series(1, 2000) returning id)
         insert into merch_order_item (id, order_id, promoter_id, product_id, product_name, quantity, unit_amount, commission_rate_bp, status, fulfillment, ticket_linked)
           select gen_random_uuid(), o.id, $1, gen_random_uuid(), '남의 굿즈', 1, 10000, 1000, 'READY', 'DELIVERY', false from o`,
        [other],
      );
      await w.admin!.pool.query('analyze merch_order, merch_order_item');
      let amount: number | null | undefined;
      const sent = await w.queriesDuring!(async () => {
        amount = await awaiting(mine);
      });
      expect(amount).toBe(3 * (20_000 + FEE));
      expect(sent.length).toBeGreaterThan(0);
      type Plan = { 'Relation Name'?: string; 'Node Type': string; 'Actual Rows': number; 'Actual Loops': number; 'Rows Removed by Filter'?: number; 'Rows Removed by Index Recheck'?: number; Plans?: Plan[] };
      const read = (p: Plan): number =>
        (p['Relation Name']?.startsWith('merch_order') ? (p['Actual Rows'] + (p['Rows Removed by Filter'] ?? 0) + (p['Rows Removed by Index Recheck'] ?? 0)) * p['Actual Loops'] : 0) + (p.Plans ?? []).reduce((n, c) => n + read(c), 0);
      let rows = 0;
      for (const q of sent) {
        const plan = await w.admin!.pool.query(`explain (analyze, format json) ${q.text}`, q.values);
        rows += read((plan.rows[0] as { 'QUERY PLAN': { Plan: Plan }[] })['QUERY PLAN'][0]!.Plan);
      }
      // 내 것은 주문 3건·품목 6개다. 여러 번 나눠 읽어도 100줄을 넘지 않고, 남의 것 2,000건을 훑으면 넘는다
      expect(rows).toBeLessThan(100);
    });
});
