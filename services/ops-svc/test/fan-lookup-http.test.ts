// F-06-5 팬 조회(SCR-066) HTTP 시험: 역할·가림·열람 사유·404·410·커서·대기 참여·문의·건·대량 조회 로그.
// 정본: docs/api/openapi.yaml /v1/ops/fan-lookups·/v1/ops/fans*, docs/design/d5-screen-blueprint.md §7.14,
// docs/features/transfer-refund.md §7.3, docs/planning/03 §3 '팬 조회' 행, docs/security/asvs/support.md 8.1.1·8.2.1·8.2.2·8.2.3·16.3.2.
// 실제 ops-svc 조립(AppModule.register, 메모리)의 Fastify 경로를 부른다. 값은 모두 가짜 계정이다.
import 'reflect-metadata';
import { Writable } from 'node:stream';
import { createService, fakeClock } from '@peaket/platform';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryAdminDataAccessStore, MemoryAuditChain } from '../src/modules/audit/index.js';
import { AuditFanAccessLog, MemoryFanAccessLog, MemoryFanLookupSource, MemoryUnmaskDailyCounter, type FanAccessLog, type FanSeed, type UnmaskDailyCounter } from '../src/modules/fan-lookup/index.js';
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
  detail(h: Record<string, string>, accountId: string): Promise<{ status: number; body: Record<string, unknown>; headers: Record<string, unknown> }>;
  unmask(h: Record<string, string>, accountId: string, body: unknown): Promise<{ status: number; body: Record<string, unknown> }>;
  list(h: Record<string, string>, kind: 'orders' | 'tickets' | 'transfers' | 'queue-entries' | 'cases', accountId: string, query?: string): Promise<{ status: number; body: Record<string, unknown>; headers: Record<string, unknown> }>;
  close(): Promise<void>;
}

async function harness(o: { accessFails?: boolean; unavailable?: boolean; identity?: FakeIdentity; accessLog?: FanAccessLog; unmaskDaily?: UnmaskDailyCounter } = {}): Promise<Harness> {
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
          orders: source.orders,
          tickets: source.tickets,
          transfers: source.transfers,
          queue: source.queue,
          cases: source.cases,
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
    async detail(h, accountId) {
      const r = await svc.http.inject({ method: 'GET', url: `/v1/ops/fans/${accountId}`, headers: h });
      return { status: r.statusCode, body: parse(r.payload), headers: r.headers };
    },
    async unmask(h, accountId, body) {
      const r = await svc.http.inject({ method: 'POST', url: `/v1/ops/fans/${accountId}/unmaskings`, headers: { ...h, 'content-type': 'application/json' }, payload: JSON.stringify(body) });
      return { status: r.statusCode, body: parse(r.payload) };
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

describe('F-06-5 ③ 계정 요약의 가림 [ASVS v5.0.0-8.1.1]', () => {
  test('F-06-5 ③ 이름·전화·이메일은 서버가 가린 값만 싣고 본인확인·로그인 수단·병합 이력·예매 제한·본인 확인 건을 함께 준다 [ASVS v5.0.0-8.1.1]', async () => {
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
