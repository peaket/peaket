// F-06-5 팬 조회(SCR-066) HTTP 시험: 역할·가림·열람 사유·404·410·커서·대기 참여·문의·건·대량 조회 로그.
// 정본: docs/api/openapi.yaml /v1/ops/fan-lookups·/v1/ops/fans*, docs/design/d5-screen-blueprint.md §7.14,
// docs/features/transfer-refund.md §7.3, docs/planning/03 §3 '팬 조회' 행, docs/security/asvs/support.md 8.1.1·8.2.1·8.2.2·8.2.3·16.3.2.
// 실제 ops-svc 조립(AppModule.register, 메모리)의 Fastify 경로를 부른다. 값은 모두 가짜 계정이다.
// ⑪·⑬(2026-12-04 kind 확인 결함 K1·K3, 계획 F-06-5 '남은 몫 2026-12-04'): 정본 docs/api/guidelines.md §2 '오류'(의존 서비스 장애는 503과 Retry-After,
// 한 type은 같은 status·title, 이름 붙은 type은 openapi x-peaket-problem-types에 있다), docs/infra.md §4.1 '클라이언트 IP'(입구가 정한 주소 하나로
// x-forwarded-for를 다시 쓴다), docs/features/identity.md §6 '출발지' ③(머리가 여럿이거나 쉼표로 이은 값은 IP가 아니므로 연결 상대 주소).
import 'reflect-metadata';
import { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import * as grpc from '@grpc/grpc-js';
import { createService, fakeClock } from '@peaket/platform';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryAdminDataAccessStore, MemoryAuditChain } from '../src/modules/audit/index.js';
import {
  AuditFanAccessLog,
  FanLookup,
  MemoryFanAccessLog,
  MemoryFanLookupSource,
  MemoryUnmaskDailyCounter,
  kstDayOf,
  type FanAccessLog,
  type FanCaseSource,
  type FanLookupModuleDeps,
  type FanOrderSource,
  type FanQueueSource,
  type FanSeed,
  type FanTicketSource,
  type FanTransferSource,
  type UnmaskDailyCounter,
} from '../src/modules/fan-lookup/index.js';
// ⑪ 세부 6: 원천이 이미 낸 팬 조회 문제(FanLookupProblem)를 만드는 도메인 함수(index는 내보내지 않는다)
import { problem } from '../src/modules/fan-lookup/domain/fan-lookup.js';
import { FakeAdminIdentity } from './admin-support.js';
import { FakeIdentity } from './support.js';

const A = '0194f065-0000-7000-8000-00000000000a';
const B = '0194f065-0000-7000-8000-00000000000b';
const C = '0194f065-0000-7000-8000-00000000000c';
const D = '0194f065-0000-7000-8000-00000000000d';
const SELF_CASE = '0194f065-0000-7000-8000-0000000000c1';
const OTHER_CASE = '0194f065-0000-7000-8000-0000000000c2';
const NOW = Date.parse('2026-12-02T05:00:00.000Z');

type Role = 'viewer' | 'operator' | 'commander' | 'cs_agent' | 'cs_lead';

function seedA(): FanSeed {
  return {
    accountId: A,
    memberCode: 'PK7-42Q9',
    nickname: '가온',
    status: 'ACTIVE',
    name: '김테스트',
    phone: '+821000005678',
    email: 'fan-looking@example.test',
    identityVerifiedAt: '2026-10-02T12:14:00.000Z',
    loginProviders: ['KAKAO', 'NAVER'],
    mergeHistory: [{ absorbedAccountId: B, mergedAt: '2026-09-01T00:00:00.000Z' }],
    bookingRestriction: { reasonCode: 'FRAUD', startsAt: '2026-11-01T00:00:00.000Z', endsAt: '2027-11-01T00:00:00.000Z', appealDueAt: '2026-11-30T00:00:00.000Z' },
    selfRequestCaseIds: [SELF_CASE],
    orders: [
      { orderId: 'order-1', orderNo: '2026120200001', reservationNo: 'R-20261202-1', kind: 'TICKET', eventId: 'event-1', title: '가짜 공연 1', status: 'CONFIRMED', amount: 120_000, orderedAt: '2026-12-01T10:00:00.000Z', buyerName: '김테스트', buyerPhone: '+821000005678' },
      { orderId: 'order-2', orderNo: '2026120200002', reservationNo: null, kind: 'MERCH', eventId: null, title: '가짜 굿즈', status: 'SHIPPED', amount: 23_000, orderedAt: '2026-11-30T10:00:00.000Z', buyerName: '김테스트', buyerPhone: null },
      // 병합 전 흡수 계정의 주문(계정 묶음으로 함께 본다)
      { orderId: 'order-3', orderNo: '2026120200003', reservationNo: 'R-20261202-3', kind: 'TICKET', eventId: 'event-2', title: '가짜 공연 2', status: 'CONFIRMED', amount: 80_000, orderedAt: '2026-11-20T10:00:00.000Z', buyerName: '이흡수', buyerPhone: '+821000009999' },
    ],
    tickets: [
      { ticketId: 'ticket-1', orderId: 'order-1', eventId: 'event-1', title: '가짜 공연 1', seatLabel: 'R구역 1열 1번', status: 'ACTIVE', issuedAt: '2026-12-01T10:01:00.000Z' },
      { ticketId: 'ticket-2', orderId: 'order-3', eventId: 'event-2', title: '가짜 공연 2', seatLabel: 'S구역 2열 2번', status: 'TRANSFER_PENDING', transferLocked: true, holderIsPayer: false, issuedAt: '2026-11-20T10:01:00.000Z' },
    ],
    transfers: [
      { offerId: 'offer-1', ticketId: 'ticket-2', direction: 'SENT', counterpartNickname: '받는사람', status: 'PENDING', createdAt: '2026-12-01T11:00:00.000Z' },
      { offerId: 'offer-2', ticketId: 'ticket-0', direction: 'RECEIVED', counterpartNickname: null, status: 'DECLINED', createdAt: '2026-11-28T11:00:00.000Z', closedAt: '2026-11-28T12:00:00.000Z' },
    ],
    queueEntries: [
      { eventId: 'event-1', title: '가짜 공연 1', status: 'ENTERED', enteredAt: '2026-12-01T09:00:00.000Z', endedAt: '2026-12-01T09:30:00.000Z' },
      { eventId: 'event-2', title: '가짜 공연 2', status: 'LEFT', enteredAt: '2026-11-20T09:00:00.000Z' },
    ],
    cases: [
      { caseId: 'case-1', kind: 'INQUIRY', targetRef: 'inquiry-1', status: 'OPEN', category: 'BOOKING_PAYMENT', assignee: null, version: 1, dueState: 'ON_TRACK', createdAt: '2026-12-01T00:00:00.000Z', progressDueAt: '2026-12-04T00:00:00.000Z' },
      { caseId: 'case-2', kind: 'DISPUTE', targetRef: 'inquiry-2', status: 'IN_PROGRESS', category: 'SELLER_DISPUTE', assignee: null, version: 2, dueState: 'DUE_SOON', createdAt: '2026-11-30T00:00:00.000Z', resultDueAt: '2026-12-10T00:00:00.000Z' },
      { caseId: 'case-3', kind: 'STATEMENT_DISPUTE', targetRef: 'statement-1', status: 'OPEN', category: '', assignee: null, version: 1, dueState: 'ON_TRACK', createdAt: '2026-11-29T00:00:00.000Z' },
      // CS 담당자에게 보이지 않는 지급 건과 조사 소명 건
      { caseId: 'case-4', kind: 'PAYOUT_FAILED', targetRef: 'payout-1', status: 'OPEN', category: '', assignee: null, version: 1, dueState: 'ON_TRACK', createdAt: '2026-11-28T00:00:00.000Z' },
      { caseId: 'case-5', kind: 'APPEAL', targetRef: 'appeal-1', status: 'OPEN', category: 'FRAUD_CASE', assignee: null, version: 1, dueState: 'ON_TRACK', createdAt: '2026-11-27T00:00:00.000Z' },
      { caseId: 'case-6', kind: 'CONTENT_REPORT', targetRef: 'review-1', status: 'OPEN', category: 'SCALPING', assignee: null, version: 1, dueState: 'ON_TRACK', createdAt: '2026-11-26T00:00:00.000Z' },
    ],
  };
}

function seeds(): FanSeed[] {
  return [
    seedA(),
    // 흡수 계정(대표 A). 주문은 A의 seed에 있지만 계정 자체도 찾을 수 있어야 한다
    { accountId: B, memberCode: 'PK8-0001', nickname: '흡수', status: 'MERGED', mergedIntoAccountId: A },
    // 보존 기간이 끝나 값을 지운 계정
    { accountId: C, memberCode: 'PK9-0001', nickname: '지운이', status: 'WITHDRAWAL_PENDING', name: null, phone: null, email: null, retentionEnded: true },
  ];
}

function logSink(): { stream: Writable; lines: () => Array<Record<string, unknown>> } {
  const chunks: string[] = [];
  const stream = new Writable({
    write(c, _e, cb) {
      chunks.push(String(c));
      cb();
    },
  });
  return {
    stream,
    lines: () =>
      chunks
        .join('')
        .split('\n')
        .filter((l) => l.trim().startsWith('{'))
        .map((l) => JSON.parse(l) as Record<string, unknown>),
  };
}

interface Harness {
  svc: Awaited<ReturnType<typeof createService>>;
  clock: ReturnType<typeof fakeClock>;
  identity: FakeIdentity;
  audit: MemoryAuditChain;
  access: MemoryFanAccessLog;
  source: MemoryFanLookupSource;
  logs: ReturnType<typeof logSink>;
  as(role: Role): Record<string, string>;
  lookup(h: Record<string, string>, body: unknown): Promise<{ status: number; body: Record<string, unknown>; headers: Record<string, unknown> }>;
  search(h: Record<string, string>, body: unknown): Promise<{ status: number; body: Record<string, unknown>; headers: Record<string, unknown> }>;
  detail(h: Record<string, string>, accountId: string): Promise<{ status: number; body: Record<string, unknown>; headers: Record<string, unknown> }>;
  unmask(h: Record<string, string>, accountId: string, body: unknown): Promise<{ status: number; body: Record<string, unknown>; headers: Record<string, unknown> }>;
  list(h: Record<string, string>, kind: 'orders' | 'tickets' | 'transfers' | 'queue-entries' | 'cases', accountId: string, query?: string): Promise<{ status: number; body: Record<string, unknown>; headers: Record<string, unknown> }>;
  close(): Promise<void>;
}

/** 목록 원천 다섯 가운데 바꿔 끼울 것(⑪: 원천 하나만 끊는다) */
type ListSources = Partial<Pick<FanLookupModuleDeps, 'orders' | 'tickets' | 'transfers' | 'queue' | 'cases'>>;

async function harness(o: { accessFails?: boolean; unavailable?: boolean; identity?: FakeIdentity; accessLog?: FanAccessLog; unmaskDaily?: UnmaskDailyCounter; lists?: ListSources } = {}): Promise<Harness> {
  const clock = fakeClock({ now: NOW });
  const identity = o.identity ?? new FakeIdentity();
  const admins = new FakeAdminIdentity();
  const audit = new MemoryAuditChain();
  const logs = logSink();
  const source = new MemoryFanLookupSource(seeds());
  const access = new MemoryFanAccessLog();
  access.fail = o.accessFails === true;
  const fan = o.unavailable
    ? {}
    : {
        fanLookup: {
          accounts: source,
          orders: o.lists?.orders ?? source.orders,
          refunds: source,
          tickets: o.lists?.tickets ?? source.tickets,
          transfers: o.lists?.transfers ?? source.transfers,
          queue: o.lists?.queue ?? source.queue,
          cases: o.lists?.cases ?? source.cases,
          accessLog: o.accessLog ?? access,
          ...(o.unmaskDaily ? { unmaskDaily: o.unmaskDaily } : {}),
        },
      };
  const svc = await createService({
    name: 'ops-svc',
    module: AppModule.register({ memory: true, auditChain: audit, adminAccounts: { identity: admins }, ...fan }),
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: logs.stream,
    adminAuthz: identity,
  });
  const parse = (payload: string): Record<string, unknown> => (payload ? (JSON.parse(payload) as Record<string, unknown>) : {});
  return {
    svc,
    clock,
    identity,
    audit,
    access,
    source,
    logs,
    as: (role) => identity.ops(role),
    async lookup(h, body) {
      const r = await svc.http.inject({ method: 'POST', url: '/v1/ops/fan-lookups', headers: { ...h, 'content-type': 'application/json' }, payload: JSON.stringify(body) });
      return { status: r.statusCode, body: parse(r.payload), headers: r.headers };
    },
    async search(h, body) {
      const r = await svc.http.inject({ method: 'POST', url: '/v1/ops/fan-searches', headers: { ...h, 'content-type': 'application/json' }, payload: JSON.stringify(body) });
      return { status: r.statusCode, body: parse(r.payload), headers: r.headers };
    },
    async detail(h, accountId) {
      const r = await svc.http.inject({ method: 'GET', url: `/v1/ops/fans/${accountId}`, headers: h });
      return { status: r.statusCode, body: parse(r.payload), headers: r.headers };
    },
    async unmask(h, accountId, body) {
      const r = await svc.http.inject({ method: 'POST', url: `/v1/ops/fans/${accountId}/unmaskings`, headers: { ...h, 'content-type': 'application/json' }, payload: JSON.stringify(body) });
      return { status: r.statusCode, body: parse(r.payload), headers: r.headers };
    },
    async list(h, kind, accountId, query = '') {
      const r = await svc.http.inject({ method: 'GET', url: `/v1/ops/fans/${accountId}/${kind}${query ? `?${query}` : ''}`, headers: h });
      return { status: r.statusCode, body: parse(r.payload), headers: r.headers };
    },
    close: () => svc.close(),
  };
}

const typeOf = (b: Record<string, unknown>): string => String(b.type ?? '').split('/').pop() ?? '';
const reason = '분쟁 접수 #123 확인';

let h: Harness;
beforeEach(async () => {
  h = await harness();
});
afterEach(async () => {
  await h.close();
});

describe('F-06-5 ① 역할과 Cache-Control [ASVS v5.0.0-8.1.1] [ASVS v5.0.0-8.2.1]', () => {
  test('F-06-5 ① viewer는 요약·찾기·열람·목록 모두 403이고 operator·commander는 요약·열람·건만, CS 둘은 다섯 목록까지 200이다 [ASVS v5.0.0-8.2.1] [ASVS v5.0.0-8.1.1]', async () => {
    const viewer = h.as('viewer');
    expect((await h.lookup(viewer, { memberCode: 'PK7-42Q9' })).status).toBe(403);
    expect((await h.detail(viewer, A)).status).toBe(403);
    expect((await h.unmask(viewer, A, { fields: ['NAME'], reason })).status).toBe(403);
    for (const kind of ['orders', 'tickets', 'transfers', 'cases'] as const) expect((await h.list(viewer, kind, A)).status, kind).toBe(403);

    for (const role of ['operator', 'commander'] as const) {
      const me = h.as(role);
      expect((await h.detail(me, A)).status, role).toBe(200);
      expect((await h.list(me, 'cases', A)).status, role).toBe(200);
      for (const kind of ['orders', 'tickets', 'transfers', 'queue-entries'] as const) expect((await h.list(me, kind, A)).status, `${role} ${kind}`).toBe(403);
    }
    for (const role of ['cs_agent', 'cs_lead'] as const) {
      const me = h.as(role);
      expect((await h.lookup(me, { orderNo: '2026120200001' })).status, role).toBe(200);
      expect((await h.detail(me, A)).status, role).toBe(200);
      for (const kind of ['orders', 'tickets', 'transfers', 'cases'] as const) expect((await h.list(me, kind, A)).status, `${role} ${kind}`).toBe(200);
      expect((await h.list(me, 'queue-entries', A, `caseId=${SELF_CASE}`)).status, role).toBe(200);
    }
    // 모든 응답은 공용 캐시에 남기지 않는다
    for (const r of [await h.detail(h.as('cs_agent'), A), await h.list(h.as('cs_agent'), 'orders', A), await h.lookup(h.as('operator'), { memberCode: 'PK7-42Q9' })]) {
      expect(String(r.headers['cache-control'])).toContain('no-store');
    }
  });
});

describe('F-06-5 ② 찾기 [ASVS v5.0.0-2.2.1]', () => {
  test('F-06-5 ② 주문번호·예매번호·회원 코드 가운데 하나로 찾고, 0개·2개·모르는 칸은 400, 0건은 404이며 가린 값만 준다 [ASVS v5.0.0-2.2.1]', async () => {
    const me = h.as('cs_agent');
    const byOrder = await h.lookup(me, { orderNo: '2026120200001' });
    expect([byOrder.status, byOrder.body.accountId, byOrder.body.memberCode, byOrder.body.nickname]).toEqual([200, A, 'PK7-42Q9', '가온']);
    expect((await h.lookup(me, { reservationNo: 'R-20261202-3' })).body.accountId).toBe(A);
    expect((await h.lookup(me, { memberCode: 'pk7-42q9' })).body.accountId).toBe(A);

    for (const bad of [{}, { orderNo: '2026120200001', memberCode: 'PK7-42Q9' }, { name: '김테스트' }, { memberCode: 'PK7-42Q9', extra: 1 }]) {
      const r = await h.lookup(me, bad);
      expect([r.status, typeOf(r.body)], JSON.stringify(bad)).toEqual([400, 'invalid-body']);
    }
    expect((await h.lookup(me, { orderNo: '2026120299999' })).status).toBe(404);
    const b = JSON.stringify(byOrder.body);
    expect(b).not.toContain('김테스트');
    expect(b).not.toContain('5678');
    expect(Object.keys(byOrder.body).sort()).toEqual(['accountId', 'memberCode', 'mergedIntoAccountId', 'nickname', 'status']);
  });
});

/** 이름·전화·이메일 찾기의 가짜 계정. 같은 이름이 둘이다 */
const searchSeeds = (): FanSeed[] => [
  { accountId: '0194f065-0000-7000-8000-0000000000e1', memberCode: 'PKE-0001', nickname: '하나', status: 'ACTIVE', name: '박가짜', phone: '010-0000-7001', email: 'One@Example.test' },
  { accountId: '0194f065-0000-7000-8000-0000000000e2', memberCode: 'PKE-0002', nickname: '두리', status: 'WITHDRAWAL_PENDING', name: '박가짜', phone: '01000007002', email: null },
];

describe('SCR-066 이름·전화·이메일로 찾기(ADR-0657) [ASVS v5.0.0-2.2.1] [ASVS v5.0.0-16.3.2]', () => {
  const codesOf = (r: { body: Record<string, unknown> }) => (r.body.items as { memberCode: string }[]).map((i) => i.memberCode);
  beforeEach(() => {
    for (const seed of searchSeeds()) h.source.seed(seed);
  });

  test('SCR-066 ② 전체가 같은 값만 가린 목록으로 주고, 없으면 빈 목록이며, viewer는 403이다', async () => {
    const me = h.as('cs_agent');
    const byName = await h.search(me, { name: ' 박가짜 ' });
    expect([byName.status, String(byName.headers['cache-control'])]).toEqual([200, 'no-store']);
    expect(byName.body).toEqual({
      items: [
        { accountId: '0194f065-0000-7000-8000-0000000000e1', memberCode: 'PKE-0001', nickname: '하나', status: 'ACTIVE', nameMasked: '박*짜', phoneMasked: '****7001', emailMasked: 'O**@Example.test' },
        { accountId: '0194f065-0000-7000-8000-0000000000e2', memberCode: 'PKE-0002', nickname: '두리', status: 'WITHDRAWAL_PENDING', nameMasked: '박*짜', phoneMasked: '****7002', emailMasked: null },
      ],
      hasMore: false,
    });
    expect(codesOf(await h.search(me, { phone: '010 0000 7002' }))).toEqual(['PKE-0002']);
    expect(codesOf(await h.search(me, { email: 'ONE@example.TEST' }))).toEqual(['PKE-0001']);
    for (const partial of [{ name: '박가' }, { phone: '0100000700' }, { email: 'example.test' }]) {
      const r = await h.search(me, partial);
      expect([r.status, r.body], JSON.stringify(partial)).toEqual([200, { items: [], hasMore: false }]);
    }
    expect((await h.search(h.as('viewer'), { name: '박가짜' })).status).toBe(403);
  });

  test('SCR-066 ② 칸이 없거나 둘이거나 모르는 칸이거나 길이가 맞지 않으면 400이고 찾은 기록을 남기지 않는다', async () => {
    for (const bad of [{}, { name: '박가짜', phone: '01000007001' }, { memberCode: 'PKE-0001' }, { name: '박' }, { name: '가'.repeat(61) }, { phone: '01000007' }, { phone: '010000070011' }, { email: 'a@' }]) {
      const r = await h.search(h.as('cs_agent'), bad);
      expect([r.status, typeOf(r.body)], JSON.stringify(bad)).toEqual([400, 'invalid-body']);
    }
    expect(h.access.searches).toEqual([]);
  });

  test('SCR-066 ② 20명을 넘으면 20명만 주고 더 있다고 알린다', async () => {
    const same = (n: number): FanSeed => ({ accountId: `0194f065-0000-7000-8000-0000000001${String(n).padStart(2, '0')}`, memberCode: `PKS-00${String(n).padStart(2, '0')}`, nickname: '동명', status: 'ACTIVE', name: '이동명' });
    for (let n = 0; n < 20; n++) h.source.seed(same(n));
    const exact = await h.search(h.as('cs_lead'), { name: '이동명' });
    expect([codesOf(exact).length, exact.body.hasMore]).toEqual([20, false]);
    h.source.seed(same(20));
    const over = await h.search(h.as('cs_lead'), { name: '이동명' });
    expect([codesOf(over).length, over.body.hasMore]).toEqual([20, true]);
  });

  test('SCR-066 ② 찾을 때마다 접속기록 LIST 한 줄에 어떤 칸으로 찾았는지와 나온 수만 남기고, 찾은 값은 기록·로그에 없다 [ASVS v5.0.0-16.3.2]', async () => {
    const store = new MemoryAdminDataAccessStore(new MemoryAuditChain());
    const x = await harness({ accessLog: new AuditFanAccessLog(store) });
    try {
      for (const seed of searchSeeds()) x.source.seed(seed);
      const me = x.as('operator');
      await x.search(me, { name: '박가짜' });
      await x.search(me, { email: 'nobody@example.test' });
      expect(store.rows).toHaveLength(2);
      expect(store.rows[0]).toMatchObject({ adminAccountId: me['x-user-id'], actorRole: 'operator', action: 'LIST', targetKind: 'FAN_PROFILE', filter: { searchedBy: 'name' }, targetCount: 2, reason: null, format: null, promoterId: null, eventId: null });
      expect(store.rows[0]!.sourceIp).not.toBe('');
      expect(store.rows[1]).toMatchObject({ filter: { searchedBy: 'email' }, targetCount: 0 });
      const kept = JSON.stringify([store.rows, x.logs.lines()]);
      for (const value of ['박가짜', 'nobody@example.test']) expect(kept).not.toContain(value);
    } finally {
      await x.close();
    }
  });

  test('SCR-066 ② 접속기록을 남기지 못하면 결과를 주지 않고 503이고, 계정 원천이 없으면 503 fan-lookup-unavailable이다 [ASVS v5.0.0-16.3.2]', async () => {
    const failing = await harness({ accessFails: true });
    const unavailable = await harness({ unavailable: true });
    try {
      for (const seed of searchSeeds()) failing.source.seed(seed);
      const r = await failing.search(failing.as('cs_agent'), { name: '박가짜' });
      expect([r.status, typeOf(r.body), r.body.items]).toEqual([503, 'fan-access-log-unavailable', undefined]);
      const u = await unavailable.search(unavailable.as('cs_agent'), { name: '박가짜' });
      expect([u.status, typeOf(u.body)]).toEqual([503, 'fan-lookup-unavailable']);
    } finally {
      await failing.close();
      await unavailable.close();
    }
  });

  test('SCR-066 ② 분당 한도와 대량 조회 경고는 주문번호·회원 코드 찾기와 함께 센다 [ASVS v5.0.0-16.3.2]', async () => {
    const me = h.as('operator');
    for (let i = 0; i < 20; i++) await h.lookup(me, { memberCode: 'PK7-42Q9' });
    await h.search(me, { name: '박가짜' });
    expect(h.logs.lines().filter((l) => l.event === 'fan-lookup-bulk')).toHaveLength(1);
    for (let i = 0; i < 39; i++) expect((await h.search(me, { name: '박가짜' })).status).toBe(200);
    const over = await h.search(me, { name: '박가짜' });
    expect([over.status, typeOf(over.body), over.headers['retry-after']]).toEqual([429, 'fan-lookup-limited', '60']);
    expect(h.access.searches).toHaveLength(40);
  });
});

describe('F-06-5 ③ 계정 요약의 가림 [ASVS v5.0.0-8.1.1]', () => {
  test('F-06-5 ③ AZ-T8 이름·전화·이메일은 서버가 가린 값만 싣고 본인확인·로그인 수단·병합 이력·예매 제한·본인 확인 건을 함께 준다 [ASVS v5.0.0-8.1.1]', async () => {
    const r = await h.detail(h.as('cs_agent'), A);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      accountId: A,
      memberCode: 'PK7-42Q9',
      nickname: '가온',
      status: 'ACTIVE',
      nameMasked: '김**트',
      phoneMasked: '****5678',
      emailMasked: 'f***@example.test',
      identityVerifiedAt: '2026-10-02T12:14:00.000Z',
      loginProviders: ['KAKAO', 'NAVER'],
      mergeHistory: [{ absorbedAccountId: B, mergedAt: '2026-09-01T00:00:00.000Z' }],
      bookingRestriction: { reasonCode: 'FRAUD', startsAt: '2026-11-01T00:00:00.000Z', endsAt: '2027-11-01T00:00:00.000Z', appealDueAt: '2026-11-30T00:00:00.000Z' },
      selfRequestCaseIds: [SELF_CASE],
    });
    const text = JSON.stringify(r.body);
    for (const raw of ['김테스트', '+821000005678', 'fan-looking@example.test']) expect(text).not.toContain(raw);
    // 보존 기간이 끝난 계정은 가린 값도 null이다
    const gone = await h.detail(h.as('cs_agent'), C);
    expect([gone.status, gone.body.nameMasked, gone.body.phoneMasked, gone.body.emailMasked]).toEqual([200, null, null, null]);
  });
});

describe('F-06-5 ④ 가림 열람 [ASVS v5.0.0-8.2.2] [ASVS v5.0.0-8.2.3] [ASVS v5.0.0-16.3.2]', () => {
  test('F-06-5 ④ 사유 5~500자를 요구하고(없음·짧음·김 422), 모르는 칸·중복 칸은 400, 없는 계정·남의 주문은 404, 주문의 이메일은 422, 보존 끝은 410이다 [ASVS v5.0.0-8.2.3] [ASVS v5.0.0-8.2.2]', async () => {
    const me = h.as('cs_agent');
    for (const [body, type] of [
      [{ fields: ['NAME'], reason: '' }, 'reason-required'],
      [{ fields: ['NAME'], reason: '네자' }, 'reason-too-short'],
      [{ fields: ['NAME'], reason: '가'.repeat(501) }, 'reason-too-long'],
    ] as const) {
      const r = await h.unmask(me, A, body);
      expect([r.status, typeOf(r.body)], JSON.stringify(body).slice(0, 30)).toEqual([422, type]);
    }
    for (const body of [{ fields: [], reason }, { fields: ['NAME', 'NAME'], reason }, { fields: ['NAME'], reason, accountId: A }]) {
      expect((await h.unmask(me, A, body)).status, JSON.stringify(body)).toBe(400);
    }
    expect((await h.unmask(me, D, { fields: ['NAME'], reason })).status).toBe(404);
    // 남의 주문 ID로는 열 수 없다
    expect((await h.unmask(me, A, { fields: ['NAME'], reason, orderId: 'order-other' })).status).toBe(404);
    expect((await h.unmask(me, A, { fields: ['EMAIL'], reason, orderId: 'order-1' })).status).toBe(422);
    const ended = await h.unmask(me, C, { fields: ['NAME'], reason });
    expect([ended.status, typeOf(ended.body)]).toEqual([410, 'retention-ended']);

    const ok = await h.unmask(me, A, { fields: ['NAME', 'PHONE'], reason: `  ${reason}  ` });
    expect([ok.status, ok.body.name, ok.body.phone, ok.body.email, ok.body.reason, ok.body.unmaskedAt]).toEqual([200, '김테스트', '+821000005678', null, reason, '2026-12-02T05:00:00.000Z']);
    expect(h.access.entries).toHaveLength(1);
    expect(h.access.entries[0]).toMatchObject({ adminAccountId: me['x-user-id'], actorRole: 'cs_agent', fanAccountId: A, fields: ['NAME', 'PHONE'], orderId: null, reason, targetCount: 2, occurredAtMs: NOW });
    expect(h.access.entries[0]!.sourceIp.length).toBeGreaterThan(0);

    // 주문 하나의 예매자 값만 연다(이메일 칸 없음)
    const order = await h.unmask(me, A, { fields: ['NAME', 'PHONE'], reason, orderId: 'order-3' });
    expect([order.status, order.body.name, order.body.phone]).toEqual([200, '이흡수', '+821000009999']);
    expect(h.access.entries[1]).toMatchObject({ orderId: 'order-3', targetCount: 2 });
  });

  test('F-06-5 ④ 접속기록을 남기지 못하면 원문을 주지 않는다(503) [ASVS v5.0.0-16.3.2]', async () => {
    const failing = await harness({ accessFails: true });
    try {
      const r = await failing.unmask(failing.as('cs_agent'), A, { fields: ['NAME', 'PHONE'], reason });
      expect([r.status, typeOf(r.body)]).toEqual([503, 'fan-access-log-unavailable']);
      expect(JSON.stringify(r.body)).not.toContain('김테스트');
      expect(failing.access.entries).toHaveLength(0);
    } finally {
      await failing.close();
    }
  });
});

describe('F-06-5 ⑤ 커서와 대량 조회 로그 [ASVS v5.0.0-2.2.1] [ASVS v5.0.0-16.3.2]', () => {
  test('F-06-5 ⑤ limit은 1~100이고, 커서로 다음 쪽을 받으면 중복·누락이 없으며 잘못된 커서는 400이다 [ASVS v5.0.0-2.2.1]', async () => {
    const me = h.as('cs_agent');
    expect((await h.list(me, 'orders', A, 'limit=0')).status).toBe(400);
    expect((await h.list(me, 'orders', A, 'limit=101')).status).toBe(400);
    expect((await h.list(me, 'orders', A, 'limit=abc')).status).toBe(400);
    expect((await h.list(me, 'orders', A, 'cursor=not-a-cursor')).status).toBe(400);

    const seen: string[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < 5; i++) {
      const r = await h.list(me, 'orders', A, `limit=1${cursor ? `&cursor=${cursor}` : ''}`);
      expect(r.status).toBe(200);
      const items = r.body.items as Array<{ orderId: string }>;
      seen.push(...items.map((x) => x.orderId));
      cursor = (r.body.nextCursor as string | null) ?? null;
      if (cursor === null) break;
    }
    expect(seen).toEqual(['order-1', 'order-2', 'order-3']);
    expect(new Set(seen).size).toBe(seen.length);

    const tickets = await h.list(me, 'tickets', A, 'limit=1');
    expect((tickets.body.items as unknown[]).length).toBe(1);
    expect(typeof tickets.body.nextCursor).toBe('string');
  });

  test('F-06-5 ⑤ 5분 안에 찾기가 20건을 넘으면 대량 조회 경고 로그를 남기고, 분당 60건을 넘으면 429다(값·계정 ID 없음) [ASVS v5.0.0-16.3.2]', async () => {
    const me = h.as('operator');
    for (let i = 0; i < 21; i++) expect((await h.lookup(me, { memberCode: 'PK7-42Q9' })).status).toBe(200);
    const bulk = h.logs.lines().filter((l) => l.event === 'fan-lookup-bulk');
    expect(bulk).toHaveLength(1);
    expect(bulk[0]).toMatchObject({ actorRole: 'operator', count: 21 });
    expect(JSON.stringify(bulk[0])).not.toContain('PK7-42Q9');
    expect(JSON.stringify(bulk[0])).not.toContain(A);

    let limited = 0;
    for (let i = 0; i < 45; i++) {
      const r = await h.lookup(me, { memberCode: 'PK7-42Q9' });
      if (r.status === 429) limited++;
    }
    expect(limited).toBe(6);
    const info = h.logs.lines().filter((l) => l.event === 'fan-lookup' && l.result === 'found');
    expect(info.length).toBe(60);
    for (const line of info) {
      expect(Object.keys(line)).not.toContain('accountId');
      expect(line).not.toHaveProperty('memberCode');
    }
  });
});

describe('F-06-5 ⑥ 대기 참여 [ASVS v5.0.0-8.2.2]', () => {
  test('SCR-066 ① 남은 환급액은 CS 둘만 그 팬이 결제한 티켓 주문에서 보고, 남의 주문·굿즈 주문·없는 주문은 같은 404다', async () => {
    h.source.seed({ accountId: D, memberCode: 'PK9-0002', nickname: '다른이', status: 'ACTIVE', orders: [{ orderId: 'order-9', orderNo: '2026120200009', kind: 'TICKET', title: '가짜 공연 1', status: 'PARTIALLY_REFUNDED', amount: 100_000, refundableAmount: 40_000, orderedAt: '2026-12-01T10:00:00.000Z' }] });
    const basis = async (role: Role, accountId: string, orderId: string) => {
      const r = await h.svc.http.inject({ method: 'GET', url: `/v1/ops/fans/${accountId}/refund-bases/${orderId}`, headers: h.as(role) });
      return { status: r.statusCode, body: JSON.parse(r.payload) as Record<string, unknown>, cache: r.headers['cache-control'] };
    };
    for (const role of ['cs_agent', 'cs_lead'] as const) {
      expect(await basis(role, D, 'order-9'), role).toEqual({ status: 200, body: { orderId: 'order-9', refundableAmount: 40_000, entryRecorded: false, entryStartsAt: null }, cache: 'no-store' });
    }
    for (const role of ['viewer', 'operator', 'commander'] as const) expect((await basis(role, D, 'order-9')).status, role).toBe(403);
    for (const [accountId, orderId] of [[A, 'order-9'], [A, 'order-2'], [A, 'order-none']] as const) {
      const r = await basis('cs_agent', accountId, orderId);
      expect([r.status, typeOf(r.body)], orderId).toEqual([404, 'not-found']);
    }
  });

  test('F-06-5 ⑥ caseId가 없으면 400, 본인 확인을 요청한 그 계정의 건이 아니면 403·보안 로그, 맞으면 순번·위험 점수 없이 준다 [ASVS v5.0.0-8.2.2]', async () => {
    const me = h.as('cs_agent');
    expect((await h.list(me, 'queue-entries', A)).status).toBe(400);
    const denied = await h.list(me, 'queue-entries', A, `caseId=${OTHER_CASE}`);
    expect([denied.status, typeOf(denied.body)]).toEqual([403, 'fan-queue-forbidden']);
    expect(h.logs.lines().some((l) => l.event === 'fan-lookup-denied' && l.resource === 'queue-entries')).toBe(true);

    const ok = await h.list(me, 'queue-entries', A, `caseId=${SELF_CASE}`);
    expect(ok.status).toBe(200);
    expect((ok.body.items as unknown[]).length).toBe(2);
    const text = JSON.stringify(ok.body);
    for (const forbidden of ['position', 'rank', 'riskScore', 'verdict']) expect(text).not.toContain(forbidden);
  });
});

describe('F-06-5 ⑦ 문의·건 [ASVS v5.0.0-8.2.2]', () => {
  test('F-06-5 ⑦ CS 담당자는 정산 이의까지 보되 지급·조사 소명·신고자 건은 빼고, operator·commander는 지급 건을 보되 조사 소명은 보지 않는다 [ASVS v5.0.0-8.2.2]', async () => {
    const ids = (b: Record<string, unknown>) => (b.items as Array<{ caseId: string }>).map((c) => c.caseId).sort();
    expect(ids((await h.list(h.as('cs_agent'), 'cases', A, 'limit=100')).body)).toEqual(['case-1', 'case-2', 'case-3']);
    expect(ids((await h.list(h.as('operator'), 'cases', A, 'limit=100')).body)).toEqual(['case-1', 'case-2', 'case-3', 'case-4']);
    expect(ids((await h.list(h.as('commander'), 'cases', A, 'limit=100')).body)).toEqual(['case-1', 'case-2', 'case-3', 'case-4']);
  });
});

describe('F-06-5 ⑧ 접속기록과 원천 없음', () => {
  test('F-06-5 ⑧ 열람 기록을 넘기지 않으면 admin_data_access 행과 ADMIN_DATA_ACCESS_RECORDED 체인 한 줄을 함께 남기고, 체인에는 행 해시만 둔다 [ASVS v5.0.0-16.3.2]', async () => {
    const chain = new MemoryAuditChain();
    const store = new MemoryAdminDataAccessStore(chain);
    const a = await harness({ accessLog: new AuditFanAccessLog(store) });
    try {
      const me = a.as('cs_lead');
      const r = await a.unmask(me, A, { fields: ['NAME', 'EMAIL'], reason });
      expect(r.status).toBe(200);
      expect(store.rows).toHaveLength(1);
      expect(store.rows[0]).toMatchObject({ adminAccountId: me['x-user-id'], actorRole: 'cs_lead', action: 'VIEW_UNMASKED', targetKind: 'FAN_PROFILE', targetCount: 2, reason });
      expect(store.rows[0]!.filter).toMatchObject({ targetAccountId: A, fields: ['NAME', 'EMAIL'] });
      const entry = chain.entries.find((e) => e.recordType === 'ADMIN_DATA_ACCESS_RECORDED');
      expect(entry).toBeDefined();
      expect(entry!.recordId).toBe(store.rows[0]!.id);
      expect(entry!.record.payload).toEqual({ rowSha256: expect.stringMatching(/^[0-9a-f]{64}$/) });
      const text = JSON.stringify(entry!.record);
      for (const hidden of ['김테스트', 'fan-looking@example.test', A, store.rows[0]!.sourceIp, reason]) expect(text).not.toContain(hidden);
    } finally {
      await a.close();
    }
  });

  test('F-06-5 ⑧ 원천 계약이 없는 환경은 0건이 아니라 503 팬 조회 불가로 답한다', async () => {
    const u = await harness({ unavailable: true });
    try {
      const r = await u.detail(u.as('cs_agent'), A);
      expect([r.status, typeOf(r.body)]).toEqual([503, 'fan-lookup-unavailable']);
      const q = await u.list(u.as('cs_agent'), 'orders', A);
      expect([q.status, typeOf(q.body)]).toEqual([503, 'fan-lookup-unavailable']);
    } finally {
      await u.close();
    }
  });
});

describe('F-06-5 ⑨ 하루 상한 공용 카운터', () => {
  test('F-06-5 ⑨ 같은 공용 카운터를 쓰는 두 파드가 하루 200회를 합산해 201번째 열람을 429로 막는다 [ASVS v5.0.0-16.3.2]', async () => {
    const identity = new FakeIdentity();
    const me = identity.ops('cs_agent');
    const counter = new MemoryUnmaskDailyCounter();
    const a = await harness({ identity, unmaskDaily: counter });
    const b = await harness({ identity, unmaskDaily: counter });
    try {
      for (let i = 0; i < 200; i++) {
        const r = await a.unmask(me, A, { fields: ['NAME'], reason });
        expect(r.status, String(i)).toBe(200);
      }
      const over = await b.unmask(me, A, { fields: ['NAME'], reason });
      expect([over.status, typeOf(over.body)]).toEqual([429, 'fan-unmask-limited']);
    } finally {
      await a.close();
      await b.close();
    }
  });
});

// ---------- ⑪ 원천 하나의 장애(K1)와 팬 조회 오류 계약 ----------

/** ticket·queue gRPC 어댑터가 원천이 없을 때 받는 실패와 같은 모양(kind 확인 로그 `14 UNAVAILABLE: No connection established`) */
const grpcUnavailable = (): grpc.ServiceError =>
  Object.assign(new Error('14 UNAVAILABLE: No connection established'), { code: grpc.status.UNAVAILABLE, details: 'No connection established', metadata: new grpc.Metadata() });

const LIST_KINDS = ['orders', 'tickets', 'transfers', 'queue-entries', 'cases'] as const;
type ListKind = (typeof LIST_KINDS)[number];
const queryOf = (kind: ListKind): string => (kind === 'queue-entries' ? `caseId=${SELF_CASE}` : '');

/**
 * 목록 원천 하나만 끊는다(장애 주입). 실패 모양은 그 자리의 실제 어댑터가 내는 것과 같다:
 * purchase·core HTTP 어댑터는 `… 503` Error(http-purchase-fan-orders.ts·http-core-fan-inquiries.ts), ticket·queue gRPC 어댑터는 UNAVAILABLE ServiceError
 */
function downList(kind: ListKind): ListSources {
  if (kind === 'orders') return { orders: { page: async () => Promise.reject(new Error('purchase-svc fan orders 503')) } satisfies FanOrderSource };
  if (kind === 'tickets') return { tickets: { page: async () => Promise.reject(grpcUnavailable()) } satisfies FanTicketSource };
  if (kind === 'transfers') return { transfers: { page: async () => Promise.reject(grpcUnavailable()) } satisfies FanTransferSource };
  if (kind === 'queue-entries') return { queue: { page: async () => Promise.reject(grpcUnavailable()) } satisfies FanQueueSource };
  return { cases: { page: async () => Promise.reject(new Error('core-svc fan inquiries 503')) } satisfies FanCaseSource };
}

/** 팬 조회 원천 장애 경고 줄(찾기·요약의 기존 줄과 같은 event·result·lookupKind 칸, 시험 리뷰 TR-05) */
const unavailableLines = (x: Harness) => x.logs.lines().filter((l) => l.event === 'fan-lookup' && l.result === 'unavailable');
/** 그 가운데 목록 다섯의 줄(lookupKind = 경로 끝 이름) */
const listUnavailableLines = (x: Harness) => unavailableLines(x).filter((l) => (LIST_KINDS as readonly unknown[]).includes(l.lookupKind));

describe('F-06-5 ⑪ 원천 하나가 끊기면 그 탭만 503', () => {
  test('F-06-5 ⑪ 세부 1 계정 원천은 살고 티켓 원천만 gRPC UNAVAILABLE이면 [티켓]은 503 fan-lookup-unavailable·Retry-After 1·no-store이고 요약과 다른 목록은 200이며, 경고에는 계정 ID·찾는 값이 없다', async () => {
    const x = await harness({ lists: downList('tickets') });
    try {
      const me = x.as('cs_agent');
      const t = await x.list(me, 'tickets', A);
      expect([t.status, typeOf(t.body), t.headers['retry-after']]).toEqual([503, 'fan-lookup-unavailable', '1']);
      expect(String(t.headers['cache-control'])).toContain('no-store');
      // 원천 오류 원문(주소·gRPC 상태 글)은 응답에 실리지 않는다
      expect(JSON.stringify(t.body)).not.toContain('No connection established');

      expect((await x.detail(me, A)).status).toBe(200);
      for (const kind of ['orders', 'transfers', 'queue-entries', 'cases'] as const) expect((await x.list(me, kind, A, queryOf(kind))).status, kind).toBe(200);

      // 원천 장애 경고는 이 한 줄뿐이고 칸 이름은 찾기·요약 경고와 같다(lookupKind)
      const warns = unavailableLines(x);
      expect(warns).toHaveLength(1);
      expect(warns[0]).toMatchObject({ level: 'warn', event: 'fan-lookup', result: 'unavailable', actorRole: 'cs_agent', lookupKind: 'tickets' });
      const text = JSON.stringify(warns[0]);
      for (const hidden of [A, B, 'PK7-42Q9', '2026120200001']) expect(text).not.toContain(hidden);
    } finally {
      await x.close();
    }
  });

  test('F-06-5 ⑪ 세부 2 주문·티켓·양도·대기 참여·문의·건 원천을 하나씩 끊으면 그 경로만 503·Retry-After 1이고 나머지 넷은 200이며, 경고의 lookupKind가 그 경로 이름이다', async () => {
    for (const down of LIST_KINDS) {
      const x = await harness({ lists: downList(down) });
      try {
        const me = x.as('cs_agent');
        const got: Record<string, Awaited<ReturnType<Harness['list']>>> = {};
        for (const kind of LIST_KINDS) got[kind] = await x.list(me, kind, A, queryOf(kind));
        expect(Object.fromEntries(LIST_KINDS.map((k) => [k, got[k]!.status])), `${down} 끊김`).toEqual(Object.fromEntries(LIST_KINDS.map((k) => [k, k === down ? 503 : 200])));
        expect([typeOf(got[down]!.body), got[down]!.headers['retry-after']], `${down} 끊김`).toEqual(['fan-lookup-unavailable', '1']);
        expect(listUnavailableLines(x).map((l) => l.lookupKind), `${down} 끊김`).toEqual([down]);
        expect(unavailableLines(x), `${down} 끊김`).toHaveLength(1);
      } finally {
        await x.close();
      }
    }
  });

  test('F-06-5 ⑪ 세부 4 팬 조회가 내는 이름 붙은 오류는 계약 목록(x-peaket-problem-types)에 있고 상태·제목이 같으며(보존 끝 retention-ended 포함), 목록 다섯·요약·찾기는 503 fan-lookup-unavailable을, 열람 503은 두 오류 이름을 선언한다', async () => {
    const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
    type Responses = Record<string, { $ref?: string; description?: string }>;
    type ContractDoc = {
      'x-peaket-problem-types'?: { base?: string; types?: Record<string, { status: number; title: string }> };
      paths: Record<string, Record<string, { responses?: Responses }>>;
    };
    const { readContract } = (await import(`${ROOT.replace(/\\/g, '/')}tools/ci/service-openapi.mjs`)) as { readContract(root: string): ContractDoc };
    const doc = readContract(ROOT);
    const types = doc['x-peaket-problem-types']?.types ?? {};
    const base = doc['x-peaket-problem-types']?.base ?? '';

    interface Seen {
      where: string;
      type: string;
      status: number;
      title: string;
      retryAfter: unknown;
    }
    const seen: Seen[] = [];
    const note = (where: string, r: { status: number; body: Record<string, unknown>; headers: Record<string, unknown> }) =>
      seen.push({ where, type: String(r.body.type ?? ''), status: r.status, title: String(r.body.title ?? ''), retryAfter: r.headers['retry-after'] });

    // 기본 조립(메모리 원천)
    const cs = h.as('cs_agent');
    note('사유 없음', await h.unmask(cs, A, { fields: ['NAME'], reason: '' }));
    note('사유 짧음', await h.unmask(cs, A, { fields: ['NAME'], reason: '네자' }));
    note('사유 김', await h.unmask(cs, A, { fields: ['NAME'], reason: '가'.repeat(501) }));
    note('주문의 이메일', await h.unmask(cs, A, { fields: ['EMAIL'], reason, orderId: 'order-1' }));
    note('보존 끝', await h.unmask(cs, C, { fields: ['NAME'], reason }));
    note('남의 건으로 대기 참여', await h.list(cs, 'queue-entries', A, `caseId=${OTHER_CASE}`));
    note('잘못된 커서', await h.list(cs, 'orders', A, 'cursor=not-a-cursor'));
    const op = h.as('operator');
    for (let i = 0; i < 60; i++) expect((await h.lookup(op, { memberCode: 'PK7-42Q9' })).status).toBe(200);
    note('찾기 분당 한도', await h.lookup(op, { memberCode: 'PK7-42Q9' }));

    // 하루 열람 한도: 같은 공용 카운터에 그날 200회가 이미 찼다
    const counter = new MemoryUnmaskDailyCounter();
    const limited = await harness({ unmaskDaily: counter });
    try {
      const me = limited.as('cs_agent');
      for (let i = 0; i < 200; i++) await counter.hit(me['x-user-id']!, A, kstDayOf(NOW));
      note('하루 열람 한도', await limited.unmask(me, A, { fields: ['NAME'], reason }));
    } finally {
      await limited.close();
    }
    const failing = await harness({ accessFails: true });
    try {
      note('접속기록 실패', await failing.unmask(failing.as('cs_agent'), A, { fields: ['NAME'], reason }));
    } finally {
      await failing.close();
    }
    // 원천 없음: 찾기·요약·열람·목록이 모두 같은 이름·같은 제목이다(guidelines §2 '한 묶음')
    const none = await harness({ unavailable: true });
    try {
      const me = none.as('cs_agent');
      note('원천 없음 찾기', await none.lookup(me, { memberCode: 'PK7-42Q9' }));
      note('원천 없음 요약', await none.detail(me, A));
      note('원천 없음 열람', await none.unmask(me, A, { fields: ['NAME'], reason }));
      note('원천 없음 주문', await none.list(me, 'orders', A));
    } finally {
      await none.close();
    }
    const ticketsDown = await harness({ lists: downList('tickets') });
    try {
      note('티켓 원천만 끊김', await ticketsDown.list(ticketsDown.as('cs_agent'), 'tickets', A));
    } finally {
      await ticketsDown.close();
    }

    // 받는 층 RolesGuard가 먼저 막아 HTTP로는 닿지 않는 403도 유스케이스가 낸다(두 번째 판정). 두 자리의 제목이 같아야 한다
    const source = new MemoryFanLookupSource(seeds());
    const fans = new FanLookup({ accounts: source, orders: source.orders, refunds: source, tickets: source.tickets, transfers: source.transfers, queue: source.queue, cases: source.cases, accessLog: new MemoryFanAccessLog(), clock: { now: () => NOW } });
    const forbidden = [
      { where: 'viewer 요약(유스케이스)', e: await fans.detail({ accountId: 'viewer-1', role: 'viewer' }, A).then(() => null, (e: unknown) => e) },
      { where: 'operator 주문(유스케이스)', e: await fans.orders({ accountId: 'operator-1', role: 'operator' }, A, {}).then(() => null, (e: unknown) => e) },
    ];
    for (const f of forbidden) {
      expect(f.e, f.where).toMatchObject({ type: 'fan-list-forbidden', status: 403 });
      const p = f.e as { type: string; status: number; title: string };
      seen.push({ where: f.where, type: `${base}${p.type}`, status: p.status, title: p.title, retryAfter: undefined });
    }

    const nameOf = (s: Seen) => s.type.split('/').pop() ?? '';
    // 아래 단언은 하나가 틀려도 나머지를 모두 본다(어느 계약 칸이 빠졌는지 한 번에 보이게)
    // 시험이 팬 조회의 오류 이름 열둘(공용 invalid-cursor·retention-ended 포함)을 모두 실제로 냈다
    expect.soft([...new Set(seen.map(nameOf))].sort()).toEqual(
      ['fan-access-log-unavailable', 'fan-list-forbidden', 'fan-lookup-limited', 'fan-lookup-unavailable', 'fan-queue-forbidden', 'fan-unmask-limited', 'field-not-on-order', 'invalid-cursor', 'reason-required', 'reason-too-long', 'reason-too-short', 'retention-ended'].sort(),
    );
    expect.soft(base).toBe('https://peaket.example/problems/');
    const wrong = seen
      .filter((s) => s.type !== `${base}${nameOf(s)}` || types[nameOf(s)]?.status !== s.status || types[nameOf(s)]?.title !== s.title)
      .map((s) => `${s.where}: ${nameOf(s)} ${s.status} '${s.title}' (목록 ${JSON.stringify(types[nameOf(s)] ?? null)})`);
    expect.soft(wrong).toEqual([]);
    // 429·503은 Retry-After를 싣는다(guidelines §2, openapi 머리말)
    const noRetry = seen.filter((s) => (s.status === 429 || s.status === 503) && !/^[1-9][0-9]*$/.test(String(s.retryAfter ?? ''))).map((s) => s.where);
    expect.soft(noRetry).toEqual([]);

    // 목록 다섯은 원천 장애 503을 계약에 선언한다(ServiceUnavailable 응답은 Retry-After 머리를 싣는다)
    for (const kind of LIST_KINDS) {
      const r503 = doc.paths[`/v1/ops/fans/{accountId}/${kind}`]?.get?.responses?.['503'];
      expect.soft(r503?.$ref, kind).toBe('#/components/responses/ServiceUnavailable');
      expect.soft(String(r503?.description ?? ''), kind).toContain('fan-lookup-unavailable');
    }
    // 요약·찾기도 원천 장애 503을 내므로 선언하고, 열람 503은 내는 이름 둘을 설명에 적는다(guidelines §2, 시험 이의 1 감독 결정, 시험 리뷰 TR-02)
    for (const [path, method] of [['/v1/ops/fans/{accountId}', 'get'], ['/v1/ops/fan-lookups', 'post']] as const) {
      const r503 = doc.paths[path]?.[method]?.responses?.['503'];
      expect.soft(r503?.$ref, path).toBe('#/components/responses/ServiceUnavailable');
      expect.soft(String(r503?.description ?? ''), path).toContain('fan-lookup-unavailable');
    }
    const unmask503 = doc.paths['/v1/ops/fans/{accountId}/unmaskings']?.post?.responses?.['503'];
    expect.soft(unmask503?.$ref, 'unmaskings').toBe('#/components/responses/ServiceUnavailable');
    for (const name of ['fan-access-log-unavailable', 'fan-lookup-unavailable']) expect.soft(String(unmask503?.description ?? ''), `unmaskings ${name}`).toContain(name);
  });

  test('F-06-5 ⑪ 세부 5 원천 실패가 gRPC 시간 초과(DEADLINE_EXCEEDED)·HTTP 시간 초과(TimeoutError)·HTTP 연결 거절(fetch failed)이어도 그 경로만 503 fan-lookup-unavailable·Retry-After 1이다', async () => {
    // 실제 어댑터가 받는 실패 모양: gRPC 마감(ticket·queue 어댑터 2초), 플랫폼 HTTP 클라이언트의 AbortSignal.timeout, 대역 서버가 없을 때의 undici 연결 거절
    const deadline: grpc.ServiceError = Object.assign(new Error('4 DEADLINE_EXCEEDED: Deadline exceeded'), { code: grpc.status.DEADLINE_EXCEEDED, details: 'Deadline exceeded', metadata: new grpc.Metadata() });
    const timeout = new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    const refused = new TypeError('fetch failed', { cause: Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:1'), { code: 'ECONNREFUSED' }) });
    const x = await harness({
      lists: {
        tickets: { page: async () => Promise.reject(deadline) } satisfies FanTicketSource,
        orders: { page: async () => Promise.reject(timeout) } satisfies FanOrderSource,
        cases: { page: async () => Promise.reject(refused) } satisfies FanCaseSource,
      },
    });
    try {
      const me = x.as('cs_agent');
      const got: Record<string, Awaited<ReturnType<Harness['list']>>> = {};
      for (const kind of LIST_KINDS) got[kind] = await x.list(me, kind, A, queryOf(kind));
      expect(Object.fromEntries(LIST_KINDS.map((k) => [k, got[k]!.status]))).toEqual({ orders: 503, tickets: 503, transfers: 200, 'queue-entries': 200, cases: 503 });
      for (const kind of ['orders', 'tickets', 'cases'] as const) {
        expect([typeOf(got[kind]!.body), got[kind]!.headers['retry-after']], kind).toEqual(['fan-lookup-unavailable', '1']);
        for (const raw of ['DEADLINE_EXCEEDED', 'aborted due to timeout', 'ECONNREFUSED', 'fetch failed']) expect(JSON.stringify(got[kind]!.body), kind).not.toContain(raw);
      }
      expect(listUnavailableLines(x).map((l) => l.lookupKind).sort()).toEqual(['cases', 'orders', 'tickets']);
    } finally {
      await x.close();
    }
  });

  test('F-06-5 ⑪ 세부 6 원천이 이미 낸 팬 조회 문제(not-found 404·invalid-cursor 400)는 503으로 덮지 않고 그 상태·이름 그대로 나가며 장애 경고를 남기지 않는다', async () => {
    const x = await harness({
      lists: {
        orders: { page: async () => Promise.reject(problem('not-found', 404, '찾을 수 없습니다')) } satisfies FanOrderSource,
        tickets: { page: async () => Promise.reject(problem('invalid-cursor', 400, '커서가 올바르지 않습니다')) } satisfies FanTicketSource,
      },
    });
    try {
      const me = x.as('cs_agent');
      const orders = await x.list(me, 'orders', A);
      const tickets = await x.list(me, 'tickets', A);
      expect([orders.status, typeOf(orders.body)]).toEqual([404, 'not-found']);
      expect([tickets.status, typeOf(tickets.body)]).toEqual([400, 'invalid-cursor']);
      expect(unavailableLines(x)).toHaveLength(0);
    } finally {
      await x.close();
    }
  });
});

// ---------- ⑬ 열람 접속기록의 접속지(K3) ----------

/** gw-ops Envoy 파드 주소(데모 kind에서 admin_data_access.source_ip에 잘못 남던 값의 모양) */
const GATEWAY_POD = '10.244.0.181';

async function unmaskFrom(x: Harness, me: Record<string, string>, net: { remoteAddress: string; xff?: string | string[]; extra?: Record<string, string> }): Promise<number> {
  const r = await x.svc.http.inject({
    method: 'POST',
    url: `/v1/ops/fans/${A}/unmaskings`,
    remoteAddress: net.remoteAddress,
    headers: { ...me, 'content-type': 'application/json', ...(net.xff !== undefined ? { 'x-forwarded-for': net.xff } : {}), ...(net.extra ?? {}) },
    payload: JSON.stringify({ fields: ['NAME'], reason }),
  });
  return r.statusCode;
}

async function rowHarness() {
  const store = new MemoryAdminDataAccessStore(new MemoryAuditChain());
  const x = await harness({ accessLog: new AuditFanAccessLog(store) });
  return { x, store };
}

describe('F-06-5 ⑬ 열람 접속기록의 접속지는 입구가 정한 손님 주소 [ASVS v5.0.0-16.3.2]', () => {
  test('F-06-5 ⑬ 세부 1 입구가 다시 쓴 x-forwarded-for 한 값(203.0.113.7)이 게이트웨이 파드 주소 대신 admin_data_access 행의 sourceIp로 남고, 앞뒤 빈칸은 떼어 낸다 [ASVS v5.0.0-16.3.2]', async () => {
    const { x, store } = await rowHarness();
    try {
      const me = x.as('commander');
      expect(await unmaskFrom(x, me, { remoteAddress: GATEWAY_POD, xff: '203.0.113.7' })).toBe(200);
      expect(await unmaskFrom(x, me, { remoteAddress: GATEWAY_POD, xff: ' 203.0.113.7 ' })).toBe(200);
      expect(store.rows.map((r) => r.sourceIp)).toEqual(['203.0.113.7', '203.0.113.7']);
    } finally {
      await x.close();
    }
  });

  test('F-06-5 ⑬ 세부 2 쉼표로 이은 값·머리 둘·IP 모양이 아닌 값·포트를 붙인 값·빈 값·공백뿐·IPv6 영역 표시·다른 앞단 머리는 믿지 않고 연결 상대 주소를 남기며, IPv6·IPv4 대응 IPv6 한 값은 그대로 남긴다 [ASVS v5.0.0-16.3.2]', async () => {
    const { x, store } = await rowHarness();
    try {
      const me = x.as('cs_lead');
      const cases: Array<{ name: string; net: { remoteAddress: string; xff?: string | string[]; extra?: Record<string, string> }; want: string }> = [
        // 바깥이 앞에 꾸민 값을 붙인 목록(입구가 다시 쓰지 않은 요청)
        { name: '쉼표 목록', net: { remoteAddress: GATEWAY_POD, xff: '198.51.100.9, 203.0.113.7' }, want: GATEWAY_POD },
        // 배열은 주입 요청 전용 모양이다. 실제 Node HTTP는 같은 머리 둘을 쉼표 목록 하나로 합친다(위 줄이 그 모양)
        { name: '머리 둘', net: { remoteAddress: GATEWAY_POD, xff: ['198.51.100.9', '203.0.113.7'] }, want: GATEWAY_POD },
        { name: 'IP 아님', net: { remoteAddress: GATEWAY_POD, xff: 'not-an-ip' }, want: GATEWAY_POD },
        { name: '포트 붙음', net: { remoteAddress: GATEWAY_POD, xff: '203.0.113.7:443' }, want: GATEWAY_POD },
        { name: '빈 값', net: { remoteAddress: GATEWAY_POD, xff: '' }, want: GATEWAY_POD },
        { name: '공백뿐', net: { remoteAddress: GATEWAY_POD, xff: '   ' }, want: GATEWAY_POD },
        // 입구는 영역 표시 없는 줄인 꼴만 쓴다(infra §4.1). 영역 표시가 붙은 값은 입구가 쓴 값이 아니고 inet 칸도 받지 않는다
        { name: 'IPv6 영역 표시', net: { remoteAddress: GATEWAY_POD, xff: 'fe80::1%eth0' }, want: GATEWAY_POD },
        { name: '다른 앞단 머리', net: { remoteAddress: GATEWAY_POD, extra: { 'x-real-ip': '203.0.113.7', forwarded: 'for=203.0.113.7' } }, want: GATEWAY_POD },
        { name: '머리 없음', net: { remoteAddress: GATEWAY_POD }, want: GATEWAY_POD },
        { name: 'IPv6 한 값', net: { remoteAddress: GATEWAY_POD, xff: '2001:db8::7' }, want: '2001:db8::7' },
        { name: 'IPv4 대응 IPv6 한 값', net: { remoteAddress: GATEWAY_POD, xff: '::ffff:203.0.113.7' }, want: '::ffff:203.0.113.7' },
      ];
      for (const c of cases) expect(await unmaskFrom(x, me, c.net), c.name).toBe(200);
      expect(store.rows.map((r) => r.sourceIp)).toEqual(cases.map((c) => c.want));
    } finally {
      await x.close();
    }
  });

  test('F-06-5 ⑬ 세부 3 접속지가 비면 원천 열람을 부르기 전에 503 fan-access-log-unavailable이고 접속기록도 남기지 않는다 [ASVS v5.0.0-16.3.2]', async () => {
    // 주입 요청은 연결 상대 주소를 비울 수 없어(light-my-request 기본 127.0.0.1) 유스케이스를 직접 부른다. 받는 층은 clientIpOf가 ''를 넘긴다(⑬ 세부 4)
    class CountingSource extends MemoryFanLookupSource {
      unmaskCalls = 0;
      override async unmask(i: Parameters<MemoryFanLookupSource['unmask']>[0]) {
        this.unmaskCalls += 1;
        return super.unmask(i);
      }
    }
    const source = new CountingSource(seeds());
    const access = new MemoryFanAccessLog();
    const fans = new FanLookup({ accounts: source, orders: source.orders, refunds: source, tickets: source.tickets, transfers: source.transfers, queue: source.queue, cases: source.cases, accessLog: access, clock: { now: () => NOW } });
    const actor = { accountId: '0194f065-0000-7000-8000-0000000000ad', role: 'cs_agent' };

    await expect(fans.unmask(actor, A, { fields: ['NAME', 'PHONE'], reason }, '')).rejects.toMatchObject({ type: 'fan-access-log-unavailable', status: 503 });
    expect(source.unmaskCalls).toBe(0);
    expect(access.entries).toHaveLength(0);

    // 같은 조립에서 접속지가 있으면 열린다(위 거절이 다른 까닭이 아니다)
    await expect(fans.unmask(actor, A, { fields: ['NAME'], reason }, '203.0.113.7')).resolves.toMatchObject({ name: '김테스트', reason });
    expect(source.unmaskCalls).toBe(1);
    expect(access.entries.map((e) => e.sourceIp)).toEqual(['203.0.113.7']);
  });
});
