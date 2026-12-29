// F-06-5 팬 조회의 실제 원천 배선 시험: 가짜 identity·ticket·queue gRPC 서버와 purchase·core HTTP 서버를 세우고,
// 실제 어댑터(GrpcIdentityFans·GrpcTicketFan·GrpcQueueFan·HttpPurchaseFanOrders·HttpEventTitles)를 거쳐
// ops HTTP 일곱 경로가 응답하는지 본다. 값은 모두 가짜 계정이다.
// ⑪ 세부 3(2026-12-04 kind 확인 결함 K1): ticket-svc 대역 서버를 닫으면 실제 gRPC 어댑터가 받은 끊김이 500이 아니라 503·Retry-After로 나간다
// (docs/api/guidelines.md §2 '의존 서비스 장애는 503과 Retry-After', 계획 F-06-5 '남은 몫 2026-12-04').
import 'reflect-metadata';
import { createServer, type Server } from 'node:http';
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { createExternalHttpClient, createService, fakeClock } from '@peaket/platform';
import { identityV1Identity, queueV1Queue, ticketV1Ticket } from '@peaket/contracts/proto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { FakeAdminIdentity } from './admin-support.js';
import { FakeIdentity } from './support.js';
import {
  CompositeFanAccountSource,
  DrizzleOpsFanCases,
  GrpcIdentityFans,
  GrpcQueueFan,
  GrpcTicketFan,
  HttpCoreFanInquiries,
  HttpEventTitles,
  HttpPurchaseFanOrders,
  type FanRestrictionReader,
  type FanLookupModuleDeps,
} from '../src/modules/fan-lookup/index.js';

const NOW = Date.parse('2026-12-02T05:00:00.000Z');
const A = '0194f065-0000-7000-8000-0000000000aa';
const B = '0194f065-0000-7000-8000-0000000000bb';
const SELF_CASE = '0194f065-0000-7000-8000-0000000000c1';
const TOKEN = 'test-internal-token';
const PROTO_OPTIONS: protoLoader.Options = { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true };
const reason = '분쟁 접수 #123 확인';

interface FakeGrpc {
  readonly address: string;
  close(): Promise<void>;
}

async function startFakeGrpc(json: unknown, packagePath: string, service: string, handlers: grpc.UntypedServiceImplementation): Promise<FakeGrpc> {
  const def = protoLoader.fromJSON(json as Parameters<typeof protoLoader.fromJSON>[0], PROTO_OPTIONS);
  const loaded = grpc.loadPackageDefinition(def) as unknown as Record<string, unknown>;
  let node: Record<string, unknown> = loaded;
  for (const part of packagePath.split('.')) node = node[part] as Record<string, unknown>;
  const ctor = node[service] as grpc.ServiceClientConstructor & { service: grpc.ServiceDefinition };
  const server = new grpc.Server();
  server.addService(ctor.service, handlers);
  const port = await new Promise<number>((resolve, reject) => {
    server.bindAsync('127.0.0.1:0', grpc.ServerCredentials.createInsecure(), (e, p) => (e ? reject(e) : resolve(p)));
  });
  return {
    address: `127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.tryShutdown(() => resolve())),
  };
}

async function startFakeHttp(handler: (req: import('node:http').IncomingMessage, body: string) => { status: number; body: unknown }): Promise<{ url: string; close(): Promise<void> }> {
  const server: Server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += String(c)));
    req.on('end', () => {
      const out = handler(req, body);
      res.statusCode = out.status;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(out.body));
    });
  });
  const port = await new Promise<number>((resolve) => server.listen(0, '127.0.0.1', () => resolve((server.address() as { port: number }).port)));
  return { url: `http://127.0.0.1:${port}`, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

const accountView = {
  account_id: A,
  member_code: 'PK7-42Q9',
  nickname: '가온',
  status: 'ACTIVE',
  name_masked: '김**트',
  phone_masked: '****5678',
  email_masked: 'f**@example.test',
  identity_verified_at: { seconds: Math.floor(Date.parse('2026-10-02T12:14:00.000Z') / 1000), nanos: 0 },
  login_providers: ['kakao', 'naver'],
  merge_history: [{ absorbed_account_id: B, merged_at: { seconds: Math.floor(Date.parse('2026-09-01T00:00:00.000Z') / 1000), nanos: 0 } }],
  account_ids: [A, B],
  retention_ended: false,
  merged_into_account_id: '',
};

let identityServer: FakeGrpc;
let ticketServer: FakeGrpc;
let queueServer: FakeGrpc;
let purchaseHttp: Awaited<ReturnType<typeof startFakeHttp>>;
let coreHttp: Awaited<ReturnType<typeof startFakeHttp>>;
// DB 대신 cs_case 한 줄을 돌려주는 가짜 풀. 실제 DrizzleOpsFanCases가 SQL 매개변수·dueState·정렬을 맡는다
const fakeCasesDb = {
  pool: {
    query: async (sql: string) =>
      sql.includes('from cs_case')
        ? {
            rows: [
              {
                id: SELF_CASE,
                kind: 'INQUIRY',
                target_ref: 'inquiry-1',
                status: 'OPEN',
                category: 'ACCOUNT',
                progress_due_at: null,
                result_due_at: null,
                assignee: null,
                version: 1,
                created_at: '2026-12-01T00:00:00.000Z',
                resolved_at: null,
                result_note: null,
              },
            ],
          }
        : { rows: [] },
  },
};

/** purchase-svc 내부 팬 경로 대역(주문번호로 계정·주문 목록·주문 원문). ⑪ 세부 3이 같은 답을 내는 두 번째 서버를 세운다 */
const purchaseHandler: Parameters<typeof startFakeHttp>[0] = (req, body) => {
  const url = new URL(req.url ?? '/', 'http://x');
  if (url.pathname.startsWith('/internal/v1/fans/by-number/')) {
    return url.pathname.endsWith('2026120200001') ? { status: 200, body: { accountId: A } } : { status: 404, body: {} };
  }
  if (url.pathname === '/internal/v1/fans/orders') {
    return {
      status: 200,
      body: {
        items: [{ orderId: 'order-1', orderNo: '2026120200001', reservationNo: '2026120200001', kind: 'TICKET', eventId: 'event-1', status: 'CONFIRMED', amount: 120_000, orderedAt: '2026-12-01T10:00:00.000Z', buyerNameMasked: '김**트', buyerPhoneMasked: '****5678' }],
        nextCursor: null,
      },
    };
  }
  if (url.pathname === '/internal/v1/orders/order-1/approval-basis') {
    // purchase-svc ApprovalBasisOrders.basis의 답 가운데 읽는 칸(services/purchase-svc booking/application/approval-basis.ts)
    return { status: 200, body: { orderId: 'order-1', payerAccountId: B, refundableAmount: 80_000, entryRecorded: true, entryOpensAt: '2026-12-10T08:00:00.000Z', orderStatus: 'PARTIALLY_REFUNDED' } };
  }
  if (url.pathname === '/internal/v1/orders/order-broken/approval-basis') return { status: 500, body: {} };
  if (url.pathname === '/internal/v1/fans/orders/unmask') {
    const parsed = JSON.parse(body || '{}') as { orderId?: unknown };
    if (parsed.orderId !== 'order-1') return { status: 404, body: {} };
    return { status: 200, body: { name: '김테스트', phone: '+821000005678' } };
  }
  return { status: 404, body: {} };
};

let svc: Awaited<ReturnType<typeof createService>>;
let identityGuard: FakeIdentity;
let admins: FakeAdminIdentity;
// ⑪ 세부 3이 티켓 원천만 바꾼 두 번째 조립을 세울 때 같은 원천 어댑터를 다시 쓴다
let titles: HttpEventTitles;
let wiredAccounts: FanLookupModuleDeps['accounts'];
let wiredOrders: FanLookupModuleDeps['orders'];
let wiredCases: FanLookupModuleDeps['cases'];
let wiredQueue: FanLookupModuleDeps['queue'];
let wiredTickets: FanLookupModuleDeps['tickets'];
let wiredTransfers: FanLookupModuleDeps['transfers'];

type Unary = grpc.handleUnaryCall<Record<string, unknown>, Record<string, unknown>>;
const ticketHandlers: { ListFanTickets: Unary; ListFanTransfers: Unary } = {
  ListFanTickets: (_call, cb) =>
    cb(null, {
      tickets: [{ ticket_id: 'ticket-1', order_id: 'order-1', event_id: 'event-1', seat_label: 'R구역 1열 1번', status: 'ACTIVE', transfer_locked: true, holder_is_payer: false, issued_at_ms: Date.parse('2026-12-01T10:01:00.000Z') }],
      next_cursor: '',
    }),
  ListFanTransfers: (_call, cb) =>
    cb(null, {
      transfers: [{ offer_id: 'offer-1', ticket_id: 'ticket-1', direction: 'SENT', counterpart_nickname_masked: '받***', status: 'OFFERED', created_at_ms: Date.parse('2026-12-01T11:00:00.000Z') }],
      next_cursor: '',
    }),
};

beforeAll(async () => {
  process.env.PEAKET_INTERNAL_GRPC_TOKEN = TOKEN;
  identityServer = await startFakeGrpc(identityV1Identity, 'peaket.identity.v1', 'FanAccountService', {
    FindFanAccount: (call: grpc.ServerUnaryCall<Record<string, unknown>, Record<string, unknown>>, cb: grpc.sendUnaryData<Record<string, unknown>>) => cb(null, call.request.member_code === 'PK7-42Q9' ? { found: true, account: accountView } : { found: false }),
    SearchFanAccounts: (call: grpc.ServerUnaryCall<Record<string, unknown>, Record<string, unknown>>, cb: grpc.sendUnaryData<Record<string, unknown>>) =>
      cb(null, call.request.phone === '01000005678' && call.request.name === '' && call.request.limit === 21 ? { accounts: [{ account_id: A, member_code: 'PK7-42Q9', nickname: '가온', status: 'ACTIVE', phone_masked: '****5678' }] } : { accounts: [] }),
    GetFanAccount: (call: grpc.ServerUnaryCall<Record<string, unknown>, Record<string, unknown>>, cb: grpc.sendUnaryData<Record<string, unknown>>) => cb(null, call.request.account_id === A ? { found: true, account: accountView } : call.request.account_id === '0194f065-0000-7000-8000-0000000000cc' ? { found: true, account: { ...accountView, account_id: '0194f065-0000-7000-8000-0000000000cc', status: 'DELETED', retention_ended: true } } : { found: false }),
    UnmaskFanAccount: (call: grpc.ServerUnaryCall<Record<string, unknown>, Record<string, unknown>>, cb: grpc.sendUnaryData<Record<string, unknown>>) => {
      if (call.request.account_id === '0194f065-0000-7000-8000-0000000000cc') return cb(null, { result: 'RETENTION_ENDED' });
      if (call.request.account_id !== A) return cb(null, { result: 'NOT_FOUND' });
      const fields = Array.isArray(call.request.fields) ? call.request.fields : [];
      return cb(null, { result: 'UNMASKED', ...(fields.includes('NAME') ? { name: '김테스트' } : {}), ...(fields.includes('PHONE') ? { phone: '+821000005678' } : {}) });
    },
  });
  ticketServer = await startFakeGrpc(ticketV1Ticket, 'peaket.ticket.v1', 'FanTicketQueryService', ticketHandlers);
  queueServer = await startFakeGrpc(queueV1Queue, 'peaket.queue.v1', 'FanQueueQueryService', {
    ListFanQueueEntries: (_call: grpc.ServerUnaryCall<Record<string, unknown>, Record<string, unknown>>, cb: grpc.sendUnaryData<Record<string, unknown>>) => cb(null, {
      entries: [{ event_id: 'event-1', status: 'WAITING', entered_at_ms: Date.parse('2026-12-01T09:00:00.000Z') }],
      next_cursor: '',
    }),
  });
  purchaseHttp = await startFakeHttp(purchaseHandler);
  coreHttp = await startFakeHttp((req) => {
    const url = new URL(req.url ?? '/', 'http://x');
    if (url.pathname.endsWith('/sale-config')) return { status: 200, body: { title: '가짜 공연 1' } };
    return { status: 404, body: {} };
  });

  const now = () => NOW;
  titles = new HttpEventTitles(createExternalHttpClient({ provider: 'core-svc', baseUrl: coreHttp.url, timeoutCapMs: 1_000 }), now, TOKEN);
  identityGuard = new FakeIdentity();
  admins = new FakeAdminIdentity();
  const identity = new GrpcIdentityFans({ address: identityServer.address, internalToken: TOKEN });
  const orders = new HttpPurchaseFanOrders(createExternalHttpClient({ provider: 'purchase-svc', baseUrl: purchaseHttp.url, timeoutCapMs: 1_000 }), titles, TOKEN);
  const ticketFan = new GrpcTicketFan({ address: ticketServer.address, internalToken: TOKEN, titles });
  const queueFan = new GrpcQueueFan({ address: queueServer.address, internalToken: TOKEN, titles });
  const restrictions: FanRestrictionReader = { activeOf: async () => ({ reasonCode: 'FRAUD', startsAt: '2026-11-01T00:00:00.000Z', endsAt: '2027-11-01T00:00:00.000Z', appealDueAt: '2026-11-30T00:00:00.000Z' }) };
  const cases = new DrizzleOpsFanCases({
    database: fakeCasesDb as never,
    now: () => NOW,
    inquiries: { list: async () => [{ inquiryId: 'inquiry-1', category: 'ACCOUNT', status: 'RECEIVED', caseId: SELF_CASE, createdAt: '2026-12-01T00:00:00.000Z' }] },
  });
  const accounts = new CompositeFanAccountSource({ identity, orders, restrictions, selfRequests: cases });
  wiredAccounts = accounts;
  wiredOrders = orders;
  wiredCases = cases;
  wiredQueue = { page: (ids, c, q) => queueFan.page(ids, c, q) };
  wiredTickets = { page: (ids, q) => ticketFan.tickets.page(ids, q) };
  wiredTransfers = { page: (ids, q) => ticketFan.transfers.page(ids, q) };
  svc = await createService({
    name: 'ops-svc',
    module: AppModule.register({ memory: true, adminAccounts: { identity: admins }, fanLookup: { accounts, orders, refunds: orders, tickets: { page: (ids, q) => ticketFan.tickets.page(ids, q) }, transfers: { page: (ids, q) => ticketFan.transfers.page(ids, q) }, queue: { page: (ids, c, q) => queueFan.page(ids, c, q) }, cases } }),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: NOW }),
    adminAuthz: identityGuard,
  });
});

afterAll(async () => {
  await svc?.close();
  await Promise.all([identityServer?.close(), ticketServer?.close(), queueServer?.close(), purchaseHttp?.close(), coreHttp?.close()]);
  delete process.env.PEAKET_INTERNAL_GRPC_TOKEN;
});

const parse = (payload: string): Record<string, unknown> => (payload ? (JSON.parse(payload) as Record<string, unknown>) : {});
const as = (role: 'viewer' | 'operator' | 'commander' | 'cs_agent' | 'cs_lead'): Record<string, string> => identityGuard.ops(role);

async function get(url: string, role: Parameters<typeof as>[0]) {
  const r = await svc.http.inject({ method: 'GET', url, headers: as(role) });
  return { status: r.statusCode, body: parse(r.payload), headers: r.headers };
}

describe('F-06-5 실제 원천 배선(가짜 gRPC·HTTP)', () => {
  test('F-06-5 찾기·요약·열람이 identity gRPC와 예매 제한·본인 확인 건을 거쳐 응답한다', async () => {
    const lookup = await svc.http.inject({ method: 'POST', url: '/v1/ops/fan-lookups', headers: { ...as('operator'), 'content-type': 'application/json' }, payload: JSON.stringify({ memberCode: 'PK7-42Q9' }) });
    expect(lookup.statusCode).toBe(200);
    expect(parse(lookup.payload).accountId).toBe(A);

    const detail = await get(`/v1/ops/fans/${A}`, 'operator');
    expect(detail.status).toBe(200);
    expect(detail.body).toMatchObject({ accountId: A, nameMasked: '김**트', bookingRestriction: { reasonCode: 'FRAUD' }, selfRequestCaseIds: [SELF_CASE] });
    expect(detail.headers?.['cache-control']).toBe('no-store');

    const unmask = await svc.http.inject({ method: 'POST', url: `/v1/ops/fans/${A}/unmaskings`, headers: { ...as('cs_lead'), 'content-type': 'application/json' }, payload: JSON.stringify({ fields: ['NAME'], reason }) });
    expect(unmask.statusCode).toBe(200);
    expect(parse(unmask.payload).name).toBe('김테스트');
    expect(parse(unmask.payload).phone ?? null).toBeNull();
  });

  test('SCR-066 ② 이름·전화·이메일 찾기는 맞춘 값 하나와 21개까지를 identity gRPC로 묻고, 없는 가린 값은 null로 답한다', async () => {
    const search = async (body: unknown) => {
      const r = await svc.http.inject({ method: 'POST', url: '/v1/ops/fan-searches', headers: { ...as('cs_agent'), 'content-type': 'application/json' }, payload: JSON.stringify(body) });
      return [r.statusCode, parse(r.payload)];
    };
    expect(await search({ phone: '010-0000-5678' })).toEqual([200, { items: [{ accountId: A, memberCode: 'PK7-42Q9', nickname: '가온', status: 'ACTIVE', nameMasked: null, phoneMasked: '****5678', emailMasked: null }], hasMore: false }]);
    expect(await search({ email: 'none@example.test' })).toEqual([200, { items: [], hasMore: false }]);
  });

  test('F-06-5 주문·티켓·양도·대기·건 목록이 실제 원천 어댑터를 거쳐 응답한다', async () => {
    const orders = await get(`/v1/ops/fans/${A}/orders`, 'cs_agent');
    expect(orders.status).toBe(200);
    expect((orders.body.items as Record<string, unknown>[])[0]).toMatchObject({ orderId: 'order-1', title: '가짜 공연 1', buyerNameMasked: '김**트' });

    const tickets = await get(`/v1/ops/fans/${A}/tickets`, 'cs_agent');
    expect(tickets.status).toBe(200);
    expect((tickets.body.items as Record<string, unknown>[])[0]).toMatchObject({ ticketId: 'ticket-1', title: '가짜 공연 1', seatLabel: 'R구역 1열 1번', transferLocked: true, holderIsPayer: false });

    const transfers = await get(`/v1/ops/fans/${A}/transfers`, 'cs_agent');
    expect(transfers.status).toBe(200);
    expect((transfers.body.items as Record<string, unknown>[])[0]).toMatchObject({ offerId: 'offer-1', direction: 'SENT', counterpartNicknameMasked: '받***' });

    const queue = await get(`/v1/ops/fans/${A}/queue-entries?caseId=${SELF_CASE}`, 'cs_agent');
    expect(queue.status).toBe(200);
    expect((queue.body.items as Record<string, unknown>[])[0]).toMatchObject({ eventId: 'event-1', title: '가짜 공연 1', status: 'WAITING' });

    const cases = await get(`/v1/ops/fans/${A}/cases`, 'operator');
    expect(cases.status).toBe(200);
    expect((cases.body.items as Record<string, unknown>[])[0]).toMatchObject({ caseId: SELF_CASE, kind: 'INQUIRY' });
  });

  test('SCR-066 ① 남은 환급액은 purchase의 승인 근거 경로에서 읽고, 흡수 계정이 결제한 주문도 보이며, purchase가 답하지 못하면 0원이 아니라 503이다', async () => {
    const ok = await get(`/v1/ops/fans/${A}/refund-bases/order-1`, 'cs_agent');
    expect([ok.status, ok.body]).toEqual([200, { orderId: 'order-1', refundableAmount: 80_000, entryRecorded: true, entryStartsAt: '2026-12-10T08:00:00.000Z' }]);
    expect((await get(`/v1/ops/fans/${A}/refund-bases/order-none`, 'cs_agent')).status).toBe(404);
    const broken = await get(`/v1/ops/fans/${A}/refund-bases/order-broken`, 'cs_agent');
    expect([broken.status, String(broken.body.type)]).toEqual([503, expect.stringContaining('fan-lookup-unavailable')]);
  });

  test('F-06-5 주문 열람은 purchase HTTP 원문 경로를 거치고, 없는 주문은 404다', async () => {
    const ok = await svc.http.inject({ method: 'POST', url: `/v1/ops/fans/${A}/unmaskings`, headers: { ...as('cs_lead'), 'content-type': 'application/json' }, payload: JSON.stringify({ fields: ['NAME', 'PHONE'], orderId: 'order-1', reason }) });
    expect(ok.statusCode).toBe(200);
    expect(parse(ok.payload)).toMatchObject({ name: '김테스트', phone: '+821000005678', email: null });

    const missing = await svc.http.inject({ method: 'POST', url: `/v1/ops/fans/${A}/unmaskings`, headers: { ...as('cs_lead'), 'content-type': 'application/json' }, payload: JSON.stringify({ fields: ['NAME'], orderId: '0194f065-0000-7000-8000-0000000000ff', reason }) });
    expect(missing.statusCode).toBe(404);
  });

  test('F-06-5 403·404·410이 원천 앞에서 지켜진다', async () => {
    expect((await get(`/v1/ops/fans/${A}`, 'viewer')).status).toBe(403);
    expect((await get('/v1/ops/fans/0194f065-0000-7000-8000-0000000000ff', 'operator')).status).toBe(404);
    const deleted = '0194f065-0000-7000-8000-0000000000cc';
    const gone = await svc.http.inject({ method: 'POST', url: `/v1/ops/fans/${deleted}/unmaskings`, headers: { ...as('cs_lead'), 'content-type': 'application/json' }, payload: JSON.stringify({ fields: ['NAME'], reason }) });
    expect(gone.statusCode).toBe(410);
  });
});

/** 목록 원천 일부만 바꾼 두 번째 조립(나머지는 위 실제 어댑터 그대로) */
async function wiredService(over: Partial<Pick<FanLookupModuleDeps, 'orders' | 'tickets' | 'transfers' | 'queue' | 'cases'>>) {
  const guard = new FakeIdentity();
  const one = await createService({
    name: 'ops-svc',
    module: AppModule.register({
      memory: true,
      adminAccounts: { identity: admins },
      fanLookup: { accounts: wiredAccounts, orders: wiredOrders, tickets: wiredTickets, transfers: wiredTransfers, queue: wiredQueue, cases: wiredCases, ...over },
    }),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: NOW }),
    adminAuthz: guard,
  });
  const me = guard.ops('cs_agent');
  const read = async (path: string) => {
    const r = await one.http.inject({ method: 'GET', url: `/v1/ops/fans/${A}/${path}`, headers: me });
    return { status: r.statusCode, body: parse(r.payload), headers: r.headers };
  };
  return { one, read };
}

const LISTS = ['orders', 'tickets', 'transfers', `queue-entries?caseId=${SELF_CASE}`, 'cases'] as const;
const nameOf = (body: Record<string, unknown>) => String(body.type ?? '').split('/').pop();

describe('F-06-5 ⑪ 원천 하나가 끊긴 실제 배선', () => {
  test('F-06-5 ⑪ 세부 3 ticket-svc 대역 서버를 닫으면 실제 gRPC 어댑터를 거친 [티켓]만 503 fan-lookup-unavailable·Retry-After 1이고 [주문]은 200이다', async () => {
    const lone = await startFakeGrpc(ticketV1Ticket, 'peaket.ticket.v1', 'FanTicketQueryService', ticketHandlers);
    let loneOpen = true;
    const ticketFan = new GrpcTicketFan({ address: lone.address, internalToken: TOKEN, titles });
    const { one, read } = await wiredService({ tickets: { page: (ids, q) => ticketFan.tickets.page(ids, q) }, transfers: { page: (ids, q) => ticketFan.transfers.page(ids, q) } });
    try {
      // 서버가 살아 있을 때는 같은 배선으로 200이다(아래 503이 배선 잘못이 아니다)
      expect((await read('tickets')).status).toBe(200);

      await lone.close();
      loneOpen = false;
      const down = await read('tickets');
      expect([down.status, nameOf(down.body), down.headers['retry-after']]).toEqual([503, 'fan-lookup-unavailable', '1']);
      expect(String(down.headers['cache-control'])).toContain('no-store');
      const orders = await read('orders');
      expect(orders.status).toBe(200);
      expect((orders.body.items as Record<string, unknown>[])[0]).toMatchObject({ orderId: 'order-1' });
    } finally {
      await one.close();
      if (loneOpen) await lone.close();
    }
  });

  test('F-06-5 ⑪ 세부 3 purchase-svc 대역 HTTP 서버를 닫으면 실제 HTTP 어댑터를 거친 [주문]만 503 fan-lookup-unavailable·Retry-After 1이고 다른 목록은 200이다', async () => {
    const lone = await startFakeHttp(purchaseHandler);
    let loneOpen = true;
    const orders = new HttpPurchaseFanOrders(createExternalHttpClient({ provider: 'purchase-svc', baseUrl: lone.url, timeoutCapMs: 1_000 }), titles, TOKEN);
    const { one, read } = await wiredService({ orders });
    try {
      expect((await read('orders')).status).toBe(200);

      await lone.close();
      loneOpen = false;
      const statuses: Record<string, number> = {};
      for (const path of LISTS) statuses[path] = (await read(path)).status;
      expect(statuses).toEqual(Object.fromEntries(LISTS.map((p) => [p, p === 'orders' ? 503 : 200])));
      const down = await read('orders');
      expect([nameOf(down.body), down.headers['retry-after']]).toEqual(['fan-lookup-unavailable', '1']);
    } finally {
      await one.close();
      if (loneOpen) await lone.close();
    }
  });

  test('F-06-5 ⑪ 세부 3 core-svc 문의 대역 HTTP 서버를 닫으면 실제 HTTP 어댑터를 거친 [문의·건]만 503 fan-lookup-unavailable·Retry-After 1이고 다른 목록은 200이다', async () => {
    // 계정 요약의 본인 확인 건(selfRequests)은 위 조립 그대로 두고 [문의·건] 목록의 문의 원천만 실제 HTTP 어댑터로 바꾼다.
    // 운영 조립(wiring.ts)은 둘이 같은 core 원천을 쓰므로 core가 멈추면 요약부터 503이다(계획 '실패 확인' 덮지 않는 것)
    const lone = await startFakeHttp((req) => {
      const url = new URL(req.url ?? '/', 'http://x');
      if (url.pathname === `/internal/v1/fans/${A}/inquiries` || url.pathname === `/internal/v1/fans/${B}/inquiries`) {
        return { status: 200, body: { items: [{ inquiryId: 'inquiry-1', category: 'ACCOUNT', status: 'RECEIVED', caseId: SELF_CASE, createdAt: '2026-12-01T00:00:00.000Z' }] } };
      }
      return { status: 404, body: {} };
    });
    let loneOpen = true;
    const cases = new DrizzleOpsFanCases({
      // type-escape: 기존 가짜 풀(위 fakeCasesDb)을 그대로 쓴다. DrizzleOpsFanCases는 pool.query만 부른다 F-06-5
      database: fakeCasesDb as never,
      now: () => NOW,
      inquiries: new HttpCoreFanInquiries(createExternalHttpClient({ provider: 'core-svc', baseUrl: lone.url, timeoutCapMs: 1_000 }), TOKEN),
    });
    const { one, read } = await wiredService({ cases });
    try {
      const before = await read('cases');
      expect(before.status).toBe(200);
      expect((before.body.items as Record<string, unknown>[])[0]).toMatchObject({ caseId: SELF_CASE });

      await lone.close();
      loneOpen = false;
      const statuses: Record<string, number> = {};
      for (const path of LISTS) statuses[path] = (await read(path)).status;
      expect(statuses).toEqual(Object.fromEntries(LISTS.map((p) => [p, p === 'cases' ? 503 : 200])));
      const down = await read('cases');
      expect([nameOf(down.body), down.headers['retry-after']]).toEqual(['fan-lookup-unavailable', '1']);
    } finally {
      await one.close();
      if (loneOpen) await lone.close();
    }
  });
});
