// 수사기관 자료 모으기 유스케이스 단위 시험(C-T17·C-T78 ①④, docs/features/control-tower.md §9 '자료 추출·제출 승인' ④·'자료 요청의 상태' P7·§14,
// ADR-0430 결정 1~8, 계획 docs/review/plans/F-03-8-ops.md §3.2~§3.5·§3.8·§5.1, 감독 결정 O-3·O-4·O-7).
//
// 약속(.claude/skills/peaket-test-antipatterns):
// - 가짜는 원천 포트(AuthoritySubjectSource·AuthorityRowSource = gRPC·ClickHouse 경계)에만 둔다. AuthorityExtraction·한 번 더 보기·CSV는 진짜다.
//   가짜는 자료 주인 서버가 정본대로 거르는 규칙(계정·기간·항목, 결제 메타는 주문 ID·승인 시각)을 흉내 내고, 부른 질의를 적는다.
//   그 짝은 통합 시험 test-int/authority-extraction.int.test.ts가 네 서비스의 실제 처리기와 실제 ClickHouse로 본다.
// - '짓궂은' 원천은 정직한 가짜에 범위 밖 행을 더하는 것이다(자료 주인 결함 흉내). 그 행만 빼면 같은 원천으로 성공하는 양성 짝을 둔다.
// - 기대 값은 정본·계획(상한 10만 [가정], 계정 ID 500·주문 ID 1,000 나누기, 기간 [시작, 끝))에서 적고, 씨앗에서 손으로 센 수를 적는다.
import { fakeClock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import {
  AuthorityExtraction,
  AuthorityExtractionFailed,
  type AuthorityExtractionLog,
  type AuthorityQuery,
  type AuthorityRow,
  type AuthorityRowSource,
  type AuthoritySources,
  type AuthoritySubjectSource,
  type DataItemKind,
  type DataRequestRecord,
  type DataRequestSubject,
} from '../src/modules/compliance/index.js';
import { columnOf, headerValue, readSubmission, sectionOf } from './authority-submission-parse.js';

const REQ = '0194c3a0-0000-7000-8000-00000000d001';
const GENERATED = Date.parse('2026-12-04T22:00:00.000Z');
const P_FROM = Date.parse('2026-11-01T00:00:00.000Z');
const P_TO = Date.parse('2026-12-01T00:00:00.000Z');
const E1 = Date.parse('2026-11-10T00:00:00.000Z');
const E2 = Date.parse('2026-11-20T00:00:00.000Z');
const at = (iso: string) => Date.parse(iso);

// 대상 계정: T1(계정 ID 대상자, M1이 흡수됨), T2(전화), T3(이메일), T4(예매번호, M4가 흡수됨). X는 남.
const T1 = '0194c3a0-0000-7000-8000-0000000000a1';
const M1 = '0194c3a0-0000-7000-8000-0000000000a2';
const T2 = '0194c3a0-0000-7000-8000-0000000000a3';
const T3 = '0194c3a0-0000-7000-8000-0000000000a4';
const T4 = '0194c3a0-0000-7000-8000-0000000000a5';
const M4 = '0194c3a0-0000-7000-8000-0000000000a6';
const X = '0194c3a0-0000-7000-8000-0000000000b1';
const S = [T1, M1, T2, T3, T4, M4].sort();

const T2_PHONE = '010-2222-3333';
const T3_EMAIL = 't3@example.com';
const T4_BOOKING = 'B-0004';
const UNKNOWN_PHONE = '010-0000-0000';
const SUBJECTS: DataRequestSubject[] = [
  { kind: 'ACCOUNT_ID', value: T1 },
  { kind: 'PHONE', value: T2_PHONE },
  { kind: 'EMAIL', value: T3_EMAIL },
  { kind: 'ORDER_NUMBER', value: T4_BOOKING },
  { kind: 'PHONE', value: UNKNOWN_PHONE },
];

interface Account {
  readonly id: string;
  readonly phone: string;
  readonly email: string;
  readonly joinedAtMs: number;
  readonly savedBookerName: string;
}
interface Order {
  readonly orderId: string;
  readonly accountId: string;
  readonly bookingNo: string;
  readonly orderedAtMs: number;
  readonly buyerName: string;
  readonly buyerPhone: string;
}
interface Payment {
  readonly orderId: string;
  readonly method: string;
  readonly approvedAtMs: number | null;
}
interface Post {
  readonly accountId: string;
  readonly reviewId: string;
  readonly body: string;
  readonly createdAtMs: number;
}
interface Access {
  readonly accountId: string;
  readonly atMs: number;
  readonly clientIp: string;
}
interface World {
  readonly accounts: Account[];
  /** [대표, 흡수] */
  readonly merges: [string, string][];
  readonly orders: Order[];
  readonly payments: Payment[];
  readonly posts: Post[];
  readonly access: Access[];
}

const account = (id: string, phone: string, email: string, savedBookerName = ''): Account => ({ id, phone, email, joinedAtMs: at('2026-01-01T00:00:00.000Z'), savedBookerName });
const order = (orderId: string, accountId: string, orderedAt: string, buyerName = '김예매', bookingNo = `B-${orderId}`): Order => ({
  orderId,
  accountId,
  bookingNo,
  orderedAtMs: at(orderedAt),
  buyerName,
  buyerPhone: '01055556666',
});

function world(): World {
  return {
    accounts: [
      account(T1, '01011110000', 't1@example.com', '홍길동'),
      account(M1, '01011110001', 'm1@example.com'),
      account(T2, '01022223333', 't2@example.com'),
      account(T3, '01033330000', T3_EMAIL),
      account(T4, '01044440000', 't4@example.com'),
      account(M4, '01044440001', 'm4@example.com'),
      account(X, '01099998888', 'x@example.com'),
    ],
    merges: [
      [T1, M1],
      [T4, M4],
    ],
    orders: [
      order('o-t1-in', T1, '2026-11-12T00:00:00.000Z'),
      order('o-m1-in', M1, '2026-11-13T00:00:00.000Z', '이병합'),
      order('o-t4-in', T4, '2026-11-14T00:00:00.000Z', '박주문', T4_BOOKING),
      // 기간 앞 주문(가상계좌 승인은 기간 안) — 결제 메타는 실리고 예매 내역·예매자 칸은 빠진다(O-3, P20)
      order('o-t1-before', T1, '2026-10-20T00:00:00.000Z'),
      order('o-x-in', X, '2026-11-12T00:00:00.000Z', 'CANARY-X-BUYER'),
    ],
    payments: [
      { orderId: 'o-t1-in', method: 'CARD', approvedAtMs: at('2026-11-12T00:05:00.000Z') },
      { orderId: 'o-t1-before', method: 'VIRTUAL_ACCOUNT', approvedAtMs: at('2026-11-02T00:00:00.000Z') },
      { orderId: 'o-x-in', method: 'CARD', approvedAtMs: at('2026-11-12T00:05:00.000Z') },
    ],
    posts: [
      { accountId: T1, reviewId: 'rev-t1', body: 'CANARY-BODY =1+1', createdAtMs: at('2026-11-15T00:00:00.000Z') },
      { accountId: X, reviewId: 'rev-x', body: 'CANARY-X-BODY', createdAtMs: at('2026-11-15T00:00:00.000Z') },
    ],
    access: [
      { accountId: T1, atMs: at('2026-11-16T00:00:00.000Z'), clientIp: '203.0.113.7' },
      { accountId: X, atMs: at('2026-11-16T00:00:00.000Z'), clientIp: '203.0.113.99' },
    ],
  };
}

const bookingRow = (o: Order): AuthorityRow => ({ kind: 'BOOKINGS', accountId: o.accountId, orderId: o.orderId, bookingNo: o.bookingNo, eventId: 'evt-1', status: 'PAID', amountKrw: 55000, orderedAtMs: o.orderedAtMs });
const buyerRow = (o: Order): AuthorityRow => ({ kind: 'BUYER', accountId: o.accountId, orderId: o.orderId, bookingNo: o.bookingNo, buyerName: o.buyerName, buyerPhone: o.buyerPhone });
const paymentRow = (p: Payment): AuthorityRow => ({ kind: 'PAYMENT_META', orderId: p.orderId, method: p.method, amountKrw: 55000, status: 'DONE', approvedAtMs: p.approvedAtMs });

const hasPeriod = (q: AuthorityQuery) => q.periodFromMs !== undefined || q.periodToMs !== undefined;
const inPeriod = (t: number, q: AuthorityQuery) => (q.periodFromMs === undefined || t >= q.periodFromMs) && (q.periodToMs === undefined || t < q.periodToMs);
const digits = (v: string) => v.replace(/[^0-9]/g, '');

type Page = { rows: readonly AuthorityRow[]; nextCursor: string };

/** 원천 포트의 메모리 가짜: 정본대로 거른 행을 쪽으로 나눠 주고, 부른 질의를 적는다. extra·pageOverride는 자료 주인 결함 흉내다 */
class FakeOwner implements AuthoritySubjectSource, AuthorityRowSource {
  readonly resolves: DataRequestSubject[][] = [];
  readonly counts: AuthorityQuery[] = [];
  readonly pages: { q: AuthorityQuery; cursor: string }[] = [];
  constructor(
    private readonly o: {
      rows?: (q: AuthorityQuery) => AuthorityRow[];
      resolveOne?: (s: DataRequestSubject) => string[];
      pageSize?: number;
      fail?: Error;
      extra?: (q: AuthorityQuery, cursor: string) => AuthorityRow[];
      pageOverride?: (q: AuthorityQuery, cursor: string, n: number) => Page | undefined;
    },
  ) {}

  async resolve(q: { dataRequestId: string; subjects: readonly DataRequestSubject[] }): Promise<readonly (readonly string[])[]> {
    this.resolves.push([...q.subjects]);
    if (this.o.fail) throw this.o.fail;
    return q.subjects.map((s) => this.o.resolveOne?.(s) ?? []);
  }

  async count(q: AuthorityQuery): Promise<number> {
    this.counts.push({ ...q, ids: [...q.ids] });
    if (this.o.fail) throw this.o.fail;
    return (this.o.rows?.(q) ?? []).length;
  }

  async page(q: AuthorityQuery, cursor: string): Promise<Page> {
    this.pages.push({ q: { ...q, ids: [...q.ids] }, cursor });
    if (this.o.fail) throw this.o.fail;
    const over = this.o.pageOverride?.(q, cursor, this.pages.length);
    if (over) return over;
    const all = this.o.rows?.(q) ?? [];
    const size = this.o.pageSize ?? 1000;
    const start = cursor === '' ? 0 : Number(cursor);
    const nextCursor = start + size < all.length ? String(start + size) : '';
    return { rows: [...all.slice(start, start + size), ...(this.o.extra?.(q, cursor) ?? [])], nextCursor };
  }

  /** 셈·뽑기 질의 모두 */
  queries(): AuthorityQuery[] {
    return [...this.counts, ...this.pages.map((p) => p.q)];
  }
}

interface OwnerTweaks {
  readonly pageSize?: number;
  readonly fail?: Partial<Record<keyof Owners, Error>>;
  readonly extra?: Partial<Record<keyof Owners, (q: AuthorityQuery, cursor: string) => AuthorityRow[]>>;
  readonly pageOverride?: Partial<Record<keyof Owners, (q: AuthorityQuery, cursor: string, n: number) => Page | undefined>>;
}
interface Owners {
  accounts: FakeOwner;
  orders: FakeOwner;
  payments: FakeOwner;
  posts: FakeOwner;
  accessLogs: FakeOwner;
}

function owners(w: World, t: OwnerTweaks = {}): Owners {
  const groupOf = (id: string): string[] => {
    const primary = w.merges.find(([, m]) => m === id)?.[0] ?? id;
    return [primary, ...w.merges.filter(([p]) => p === primary).map(([, m]) => m)];
  };
  const common = (k: keyof Owners) => ({
    ...(t.pageSize !== undefined ? { pageSize: t.pageSize } : {}),
    ...(t.fail?.[k] ? { fail: t.fail[k] } : {}),
    ...(t.extra?.[k] ? { extra: t.extra[k] } : {}),
    ...(t.pageOverride?.[k] ? { pageOverride: t.pageOverride[k] } : {}),
  });
  return {
    accounts: new FakeOwner({
      ...common('accounts'),
      resolveOne: (s) => {
        if (s.kind === 'ACCOUNT_ID') return groupOf(s.value);
        if (s.kind === 'PHONE') return w.accounts.filter((a) => digits(a.phone) === digits(s.value)).flatMap((a) => groupOf(a.id));
        if (s.kind === 'EMAIL') return w.accounts.filter((a) => a.email === s.value.toLowerCase()).flatMap((a) => groupOf(a.id));
        return [];
      },
      rows: (q) =>
        q.item !== 'SUBSCRIBER_INFO'
          ? []
          : w.accounts
              .filter((a) => q.ids.includes(a.id))
              .map((a) => ({ kind: 'SUBSCRIBER_INFO', accountId: a.id, phone: a.phone, email: a.email, joinedAtMs: a.joinedAtMs, savedBookerName: a.savedBookerName })),
    }),
    orders: new FakeOwner({
      ...common('orders'),
      resolveOne: (s) => (s.kind === 'ORDER_NUMBER' ? w.orders.filter((o) => o.bookingNo === s.value).map((o) => o.accountId) : []),
      rows: (q) => {
        const scoped = w.orders.filter((o) => q.ids.includes(o.accountId) && inPeriod(o.orderedAtMs, q));
        if (q.item === 'BOOKINGS') return scoped.map(bookingRow);
        if (q.item === 'BUYER_INFO') return scoped.map(buyerRow);
        return [];
      },
    }),
    payments: new FakeOwner({
      ...common('payments'),
      rows: (q) => w.payments.filter((p) => q.ids.includes(p.orderId) && (!hasPeriod(q) || (p.approvedAtMs !== null && inPeriod(p.approvedAtMs, q)))).map(paymentRow),
    }),
    posts: new FakeOwner({
      ...common('posts'),
      rows: (q) =>
        w.posts
          .filter((p) => q.ids.includes(p.accountId) && inPeriod(p.createdAtMs, q))
          .map((p) => ({ kind: 'POSTS', accountId: p.accountId, reviewId: p.reviewId, eventId: 'evt-1', body: p.body, status: 'VISIBLE', createdAtMs: p.createdAtMs })),
    }),
    accessLogs: new FakeOwner({
      ...common('accessLogs'),
      rows: (q) =>
        w.access
          .filter((a) => q.ids.includes(a.accountId) && inPeriod(a.atMs, q))
          .map((a) => ({ kind: 'ACCESS_LOGS', accountId: a.accountId, atMs: a.atMs, clientIp: a.clientIp, userAgent: 'UA-test' })),
    }),
  };
}

interface LogEntry {
  readonly level: 'info' | 'warn';
  readonly obj: Record<string, unknown>;
  readonly msg: string;
}
function recordingLog(): { log: AuthorityExtractionLog; entries: LogEntry[] } {
  const entries: LogEntry[] = [];
  return {
    entries,
    log: {
      info: (obj, msg) => void entries.push({ level: 'info', obj, msg }),
      warn: (obj, msg) => void entries.push({ level: 'warn', obj, msg }),
    },
  };
}

function harness(w: World = world(), o: OwnerTweaks & { rowLimit?: number; without?: readonly (keyof Owners)[] } = {}) {
  const f = owners(w, o);
  const sources: AuthoritySources = {
    ...(o.without?.includes('accounts') ? {} : { accounts: f.accounts }),
    ...(o.without?.includes('orders') ? {} : { orders: f.orders }),
    ...(o.without?.includes('payments') ? {} : { payments: f.payments }),
    ...(o.without?.includes('posts') ? {} : { posts: f.posts }),
    ...(o.without?.includes('accessLogs') ? {} : { accessLogs: f.accessLogs }),
  };
  const log = recordingLog();
  const uc = new AuthorityExtraction({ sources, clock: fakeClock({ now: GENERATED }), log: log.log, ...(o.rowLimit !== undefined ? { rowLimit: o.rowLimit } : {}) });
  return { uc, f, log };
}

function requestOf(o: { items: readonly DataItemKind[]; from?: number; to?: number; subjects?: DataRequestSubject[] }): DataRequestRecord {
  return {
    requestId: REQ,
    requestedBy: '0194c3a0-0000-7000-8000-0000000000f1',
    idempotencyKey: 'ct17-key',
    requestHash: 'b'.repeat(64),
    requester: 'POLICE',
    agencyName: '서울경찰청',
    kind: 'SUBSCRIBER',
    receivedAtMs: at('2026-12-01T00:00:00.000Z'),
    dueAtMs: at('2026-12-10T00:00:00.000Z'),
    legalBasis: '전기통신사업법 제83조 제3항',
    purpose: '수사',
    subjects: o.subjects ?? SUBJECTS,
    dataItems: [...o.items],
    ...(o.from !== undefined ? { periodFromMs: o.from } : {}),
    ...(o.to !== undefined ? { periodToMs: o.to } : {}),
    checklist: { legalBasisChecked: true, purposeChecked: true, scopeChecked: true, dueChecked: true, courtWarrantAttached: false },
    note: '',
    status: 'APPROVED',
    version: 3,
    createdAtMs: at('2026-12-01T00:00:00.000Z'),
    updatedAtMs: at('2026-12-01T00:00:00.000Z'),
  };
}

/** 추출 입력(요청서 기간은 request에, 추출 기간은 바깥 칸에) */
const input = (items: readonly DataItemKind[], o: { reqFrom?: number; reqTo?: number; from?: number; to?: number; subjects?: DataRequestSubject[] } = { reqFrom: P_FROM, reqTo: P_TO }) => ({
  request: requestOf({ items, ...(o.reqFrom !== undefined ? { from: o.reqFrom } : {}), ...(o.reqTo !== undefined ? { to: o.reqTo } : {}), ...(o.subjects ? { subjects: o.subjects } : {}) }),
  dataItems: items,
  ...(o.from !== undefined ? { periodFromMs: o.from } : {}),
  ...(o.to !== undefined ? { periodToMs: o.to } : {}),
});

const ALL_ITEMS: DataItemKind[] = ['SUBSCRIBER_INFO', 'BOOKINGS', 'BUYER_INFO', 'POSTS', 'ACCESS_LOGS'];

/** 거부 값을 받아 둔다(단언은 바깥에서 늘 한다) */
const failureOf = async (p: Promise<unknown>): Promise<unknown> => p.then(() => 'resolved', (e: unknown) => e);

async function extractOk(uc: AuthorityExtraction, i: ReturnType<typeof input>) {
  const r = await uc.extract(i);
  if (!r) throw new Error('뽑기 결과가 없다');
  expect(r.mediaType).toBe('text/csv');
  return readSubmission(r.bytes);
}

const sortedUnique = (xs: readonly string[]) => [...new Set(xs)].sort();
const idsOf = (qs: readonly AuthorityQuery[]) => sortedUnique(qs.flatMap((q) => q.ids));

describe('C-T17 대상자 잇기·유효 기간·나눠 묻기', () => {
  test('C-T17 ⓐ 전화·이메일·계정 ID는 identity, 예매번호는 purchase로 잇고 그 계정을 identity에 계정 ID로 다시 보내며, 모든 원천 질의가 대상 계정 묶음 안이고 못 찾은 대상자 수가 머리에 든다', async () => {
    const { uc, f } = harness();
    const counts = await uc.countRows(input(ALL_ITEMS));
    const s = await extractOk(uc, input(ALL_ITEMS));

    // 잇기: purchase는 예매번호만, identity는 예매번호를 받지 않고 그 주문의 계정을 ACCOUNT_ID로 받는다(병합 묶음 M4를 얻으려고)
    expect(f.orders.resolves.flat()).toEqual(expect.arrayContaining([{ kind: 'ORDER_NUMBER', value: T4_BOOKING }]));
    expect(f.orders.resolves.flat().filter((x) => x.kind !== 'ORDER_NUMBER')).toEqual([]);
    const toIdentity = f.accounts.resolves.flat();
    expect(toIdentity.filter((x) => x.kind === 'ORDER_NUMBER')).toEqual([]);
    expect(toIdentity).toEqual(
      expect.arrayContaining([
        { kind: 'ACCOUNT_ID', value: T1 },
        { kind: 'PHONE', value: T2_PHONE },
        { kind: 'EMAIL', value: T3_EMAIL },
        { kind: 'PHONE', value: UNKNOWN_PHONE },
        { kind: 'ACCOUNT_ID', value: T4 },
      ]),
    );

    // 계정 묶음 S(병합 포함)만 원천에 간다. 남 X는 어디에도 가지 않는다
    for (const [name, owner] of [
      ['accounts', f.accounts],
      ['orders', f.orders],
      ['posts', f.posts],
      ['accessLogs', f.accessLogs],
    ] as const) {
      expect({ name, ids: idsOf(owner.queries()) }).toEqual({ name, ids: S });
    }
    // 결제 메타는 S의 주문 전부(기간 앞 주문 포함)로 묻는다(O-3)
    expect(idsOf(f.payments.queries())).toEqual(['o-m1-in', 'o-t1-before', 'o-t1-in', 'o-t4-in']);

    // 파일: 모든 행이 S 안, 남의 값 없음, 못 찾은 대상자 1(값은 싣지 않음)
    expect(headerValue(s, '찾지 못한 대상자 수')).toBe('1');
    expect(s.text).not.toContain(UNKNOWN_PHONE);
    expect(sortedUnique(columnOf(sectionOf(s, '통신이용자정보'), '계정 ID'))).toEqual(S);
    expect(columnOf(sectionOf(s, '예매 내역'), '주문 ID').sort()).toEqual(['o-m1-in', 'o-t1-in', 'o-t4-in']);
    expect(columnOf(sectionOf(s, '구매자 정보 — 예매자'), '주문 ID').sort()).toEqual(['o-m1-in', 'o-t1-in', 'o-t4-in']);
    expect(columnOf(sectionOf(s, '구매자 정보 — 결제'), '주문 ID').sort()).toEqual(['o-t1-before', 'o-t1-in']);
    expect(columnOf(sectionOf(s, '관련 게시물'), '후기 ID')).toEqual(['rev-t1']);
    expect(columnOf(sectionOf(s, '접속기록'), '접속 IP')).toEqual(['203.0.113.7']);
    for (const canary of [X, 'CANARY-X-BUYER', 'CANARY-X-BODY', 'o-x-in', '203.0.113.99']) expect({ canary, found: s.text.includes(canary) }).toEqual({ canary, found: false });

    // 셈(O-7): 항목별 수, BUYER_INFO = 예매자 칸 3 + 결제 메타 2
    expect(counts).toEqual({ SUBSCRIBER_INFO: 6, BOOKINGS: 3, BUYER_INFO: 5, POSTS: 1, ACCESS_LOGS: 1 });
  });

  test.each([
    { label: '요청서 기간만', reqFrom: P_FROM, reqTo: P_TO, want: [P_FROM, P_TO], header: '2026-11-01T09:00:00.000+09:00 ~ 2026-12-01T09:00:00.000+09:00' },
    { label: '요청서 기간 + 추출 시작만', reqFrom: P_FROM, reqTo: P_TO, from: E1, want: [E1, P_TO], header: '2026-11-10T09:00:00.000+09:00 ~ 2026-12-01T09:00:00.000+09:00' },
    { label: '요청서 시작만 + 추출 끝만', reqFrom: P_FROM, to: E2, want: [P_FROM, E2], header: '2026-11-01T09:00:00.000+09:00 ~ 2026-11-20T09:00:00.000+09:00' },
    { label: '둘 다', reqFrom: P_FROM, reqTo: P_TO, from: E1, to: E2, want: [E1, E2], header: '2026-11-10T09:00:00.000+09:00 ~ 2026-11-20T09:00:00.000+09:00' },
    { label: '둘 다 없음', want: [null, null], header: '지정 없음 ~ 지정 없음' },
  ])('C-T17 ⓑ 유효 기간은 요청서 기간 ∩ 추출 기간이다($label) — 사건 자료 질의에 그 기간이 가고, 통신이용자정보 질의에는 기간이 없다', async (c) => {
    const { uc, f } = harness();
    const items: DataItemKind[] = ['SUBSCRIBER_INFO', 'BOOKINGS'];
    const i = input(items, {
      ...(c.reqFrom !== undefined ? { reqFrom: c.reqFrom } : {}),
      ...(c.reqTo !== undefined ? { reqTo: c.reqTo } : {}),
      ...(c.from !== undefined ? { from: c.from } : {}),
      ...(c.to !== undefined ? { to: c.to } : {}),
    });
    await uc.countRows(i);
    const s = await extractOk(uc, i);

    const bookingQs = f.orders.queries().filter((q) => q.item === 'BOOKINGS');
    expect(f.orders.counts.length).toBeGreaterThan(0);
    expect(f.orders.pages.length).toBeGreaterThan(0);
    expect(sortedUnique(bookingQs.map((q) => JSON.stringify([q.periodFromMs ?? null, q.periodToMs ?? null])))).toEqual([JSON.stringify(c.want)]);

    const subscriberQs = f.accounts.queries();
    expect(f.accounts.counts.length).toBeGreaterThan(0);
    expect(f.accounts.pages.length).toBeGreaterThan(0);
    expect(subscriberQs.map((q) => ({ item: q.item, from: q.periodFromMs, to: q.periodToMs }))).toEqual(subscriberQs.map(() => ({ item: 'SUBSCRIBER_INFO', from: undefined, to: undefined })));

    expect(headerValue(s, '기간')).toBe(c.header);
  });

  test('C-T17 ⓒ BUYER_INFO는 BOOKINGS를 기간 없이 읽고 그 주문 ID 전부(1,500개 → 1,000·500)로 결제 메타를 부르며, 계정 ID 600개는 500·100으로 나눠 보낸다', async () => {
    const ids = Array.from({ length: 600 }, (_, i) => `0194c3a0-0000-7000-8000-${String(i).padStart(12, '0')}`);
    const orders: Order[] = Array.from({ length: 1500 }, (_, i) => order(`o-${String(i).padStart(4, '0')}`, ids[i % 600]!, i % 3 === 0 ? '2026-10-15T00:00:00.000Z' : '2026-11-15T00:00:00.000Z'));
    const big: World = {
      accounts: ids.map((id) => account(id, `0105${id.slice(-7)}`, `${id}@example.com`)),
      merges: ids.slice(1).map((id) => [ids[0]!, id] as [string, string]),
      orders,
      payments: orders.map((o) => ({ orderId: o.orderId, method: 'CARD', approvedAtMs: at('2026-11-05T00:00:00.000Z') })),
      posts: [],
      access: [],
    };
    const { uc, f } = harness(big);
    const s = await extractOk(uc, input(['BUYER_INFO'], { reqFrom: P_FROM, reqTo: P_TO, subjects: [{ kind: 'ACCOUNT_ID', value: ids[0]! }] }));

    const firstPages = (owner: FakeOwner, item: DataItemKind) => owner.pages.filter((p) => p.cursor === '' && p.q.item === item).map((p) => p.q);
    // 내부 잇기용 BOOKINGS: 기간 없이, 계정 ID 500·100
    const internal = firstPages(f.orders, 'BOOKINGS');
    expect(internal.map((q) => q.ids.length).sort((a, b) => b - a)).toEqual([500, 100]);
    expect(idsOf(internal)).toEqual([...ids].sort());
    expect(f.orders.queries().filter((q) => q.item === 'BOOKINGS').every((q) => q.periodFromMs === undefined && q.periodToMs === undefined)).toBe(true);
    // 예매자 칸: 유효 기간, 계정 ID 500·100
    const buyer = firstPages(f.orders, 'BUYER_INFO');
    expect(buyer.map((q) => q.ids.length).sort((a, b) => b - a)).toEqual([500, 100]);
    expect(buyer.every((q) => q.periodFromMs === P_FROM && q.periodToMs === P_TO)).toBe(true);
    // 결제 메타: 기간 앞 주문(500개)까지 모든 주문 ID, 1,000·500, 겹침 없음
    const pay = f.payments.pages.filter((p) => p.cursor === '').map((p) => p.q);
    expect(pay.map((q) => q.ids.length).sort((a, b) => b - a)).toEqual([1000, 500]);
    expect(idsOf(pay)).toEqual(orders.map((o) => o.orderId).sort());
    expect(pay.every((q) => q.periodFromMs === P_FROM && q.periodToMs === P_TO)).toBe(true);

    expect(sectionOf(s, '구매자 정보 — 예매자').declaredRows).toBe(1000);
    expect(sectionOf(s, '구매자 정보 — 결제').declaredRows).toBe(1500);
    expect(sectionOf(s, '구매자 정보 — 결제').rows).toHaveLength(1500);
  });
});

describe('C-T78 ④ 자료 주인이 범위 밖 행을 섞으면 뽑기 실패(한 번 더 보기)', () => {
  /** 정직한 가짜의 첫 쪽에 범위 밖 행을 더한다(item이 있으면 그 항목 질의에만) */
  const tamper = (owner: keyof Owners, item: DataItemKind | undefined, rows: AuthorityRow[]): OwnerTweaks => {
    const extra: NonNullable<OwnerTweaks['extra']> = {};
    extra[owner] = (q, cursor) => (cursor === '' && (item === undefined || q.item === item) ? rows : []);
    return { extra };
  };
  const w = world();
  const byId = (id: string) => w.orders.find((o) => o.orderId === id)!;
  const subscriberRow = (accountId: string): AuthorityRow => ({ kind: 'SUBSCRIBER_INFO', accountId, phone: '01099998888', email: 'x@example.com', joinedAtMs: at('2026-01-01T00:00:00.000Z'), savedBookerName: '' });
  const postRow = (reviewId: string, accountId: string, createdAtMs: number): AuthorityRow => ({ kind: 'POSTS', accountId, reviewId, eventId: 'evt-1', body: '섞인 후기', status: 'VISIBLE', createdAtMs });
  const accessRow = (accountId: string, atMs: number): AuthorityRow => ({ kind: 'ACCESS_LOGS', accountId, atMs, clientIp: '203.0.113.200', userAgent: 'UA-mixed' });
  /** 정직한 원천의 항목별 파일 행 수(양성 짝) */
  const honest: Record<string, [string, number][]> = {
    BOOKINGS: [['예매 내역', 3]],
    BUYER_INFO: [
      ['구매자 정보 — 예매자', 3],
      ['구매자 정보 — 결제', 2],
    ],
    SUBSCRIBER_INFO: [['통신이용자정보', 6]],
    POSTS: [['관련 게시물', 1]],
    ACCESS_LOGS: [['접속기록', 1]],
  };

  test.each<{ label: string; items: DataItemKind[]; t: OwnerTweaks }>([
    { label: 'ⓐ 남의 계정 예매 행', items: ['BOOKINGS'], t: tamper('orders', 'BOOKINGS', [bookingRow(byId('o-x-in'))]) },
    { label: 'ⓑ 기간 끝 경계와 같은 시각의 예매 행', items: ['BOOKINGS'], t: tamper('orders', 'BOOKINGS', [bookingRow({ ...byId('o-t1-in'), orderId: 'o-t1-edge', orderedAtMs: P_TO })]) },
    { label: 'ⓑ 기간 시작 앞의 예매 행', items: ['BOOKINGS'], t: tamper('orders', 'BOOKINGS', [bookingRow({ ...byId('o-t1-in'), orderId: 'o-t1-early', orderedAtMs: P_FROM - 1 })]) },
    { label: 'ⓒ 기간 밖 주문의 예매자 칸', items: ['BUYER_INFO'], t: tamper('orders', 'BUYER_INFO', [buyerRow(byId('o-t1-before'))]) },
    { label: 'ⓓ 보내지 않은 주문 ID의 결제 메타', items: ['BUYER_INFO'], t: tamper('payments', undefined, [paymentRow({ orderId: 'o-x-in', method: 'CARD', approvedAtMs: at('2026-11-12T00:05:00.000Z') })]) },
    { label: 'ⓔ 기간을 줬는데 승인 시각이 없는 결제 메타', items: ['BUYER_INFO'], t: tamper('payments', undefined, [paymentRow({ orderId: 'o-m1-in', method: 'VIRTUAL_ACCOUNT', approvedAtMs: null })]) },
    { label: 'ⓕ BOOKINGS를 물었는데 BUYER 꼬리표 행', items: ['BOOKINGS'], t: tamper('orders', 'BOOKINGS', [buyerRow(byId('o-m1-in'))]) },
    // 항목마다 같은 한 번 더 보기(시험 리뷰 TR-02): 통신이용자정보·관련 게시물·접속기록
    { label: 'ⓐ 남의 계정 통신이용자정보 행', items: ['SUBSCRIBER_INFO'], t: tamper('accounts', 'SUBSCRIBER_INFO', [subscriberRow(X)]) },
    { label: 'ⓐ 남의 계정 게시물 행', items: ['POSTS'], t: tamper('posts', 'POSTS', [postRow('rev-x-in', X, at('2026-11-15T00:00:00.000Z'))]) },
    { label: 'ⓑ 기간 시작 앞의 게시물 행', items: ['POSTS'], t: tamper('posts', 'POSTS', [postRow('rev-t1-early', T1, P_FROM - 1)]) },
    { label: 'ⓑ 기간 끝 경계와 같은 시각의 게시물 행', items: ['POSTS'], t: tamper('posts', 'POSTS', [postRow('rev-t1-edge', T1, P_TO)]) },
    { label: 'ⓐ 남의 계정 접속기록 행', items: ['ACCESS_LOGS'], t: tamper('accessLogs', 'ACCESS_LOGS', [accessRow(X, at('2026-11-16T00:00:00.000Z'))]) },
    { label: 'ⓑ 기간 시작 앞의 접속기록 행', items: ['ACCESS_LOGS'], t: tamper('accessLogs', 'ACCESS_LOGS', [accessRow(T1, P_FROM - 1)]) },
    { label: 'ⓑ 기간 끝 경계와 같은 시각의 접속기록 행', items: ['ACCESS_LOGS'], t: tamper('accessLogs', 'ACCESS_LOGS', [accessRow(T1, P_TO)]) },
  ])('C-T78 ④ $label → out-of-scope이고 결과(파일)가 없다', async (c) => {
    const bad = harness(world(), c.t);
    const err = await failureOf(bad.uc.extract(input(c.items)));
    expect(err).toBeInstanceOf(AuthorityExtractionFailed);
    expect(err).toMatchObject({ result: 'out-of-scope' });

    // 양성 짝: 같은 원천이 범위 안 행만 주면 성공하고 행 수가 맞다
    const good = harness(world());
    const s = await extractOk(good.uc, input(c.items));
    expect(s.sections.map((x) => [x.name, x.declaredRows])).toEqual(honest[c.items[0]!]);
  });
});

describe('C-T78 ① 원천 실패·쪽 넘김·상한·로그', () => {
  test('C-T78 ① ⓐ 원천 하나가 던지거나 배선되지 않으면 다른 항목이 성공해도 뽑기 전체가 source-error이고 셈도 던진다', async () => {
    const items: DataItemKind[] = ['BOOKINGS', 'POSTS'];
    const thrown = harness(world(), { fail: { posts: new Error('CANARY-SOURCE-ERR 010-2222-3333') } });
    const e1 = await failureOf(thrown.uc.extract(input(items)));
    expect(e1).toBeInstanceOf(AuthorityExtractionFailed);
    expect(e1).toMatchObject({ result: 'source-error', item: 'POSTS' });
    const c1 = await failureOf(thrown.uc.countRows(input(items)));
    expect(c1).toBeInstanceOf(AuthorityExtractionFailed);
    expect(c1).toMatchObject({ result: 'source-error' });

    const unwired = harness(world(), { without: ['posts'] });
    const e2 = await failureOf(unwired.uc.extract(input(items)));
    expect(e2).toBeInstanceOf(AuthorityExtractionFailed);
    expect(e2).toMatchObject({ result: 'source-error', item: 'POSTS' });
    expect(await failureOf(unwired.uc.countRows(input(items)))).toMatchObject({ result: 'source-error' });

    // 잇기 원천(identity)이 던져도 같다
    const resolveFails = harness(world(), { fail: { accounts: new Error('CANARY-SOURCE-ERR') } });
    expect(await failureOf(resolveFails.uc.extract(input(['BOOKINGS'])))).toMatchObject({ result: 'source-error' });

    // 양성 짝: 원천이 다 살아 있으면 둘 다 성공한다
    const ok = harness(world());
    expect(await ok.uc.countRows(input(items))).toEqual({ BOOKINGS: 3, POSTS: 1 });
    const s = await extractOk(ok.uc, input(items));
    expect(s.sections.map((x) => [x.name, x.declaredRows])).toEqual([
      ['예매 내역', 3],
      ['관련 게시물', 1],
    ]);
  });

  test('C-T78 ① ⓑ 같은 커서가 다시 오거나 같은 주문 ID가 두 쪽에 오면 source-error이고, 보통은 nextCursor가 빌 때까지 쪽을 다 넘긴다', async () => {
    let n = 0;
    const sameCursor = harness(world(), {
      pageOverride: {
        orders: (q) => {
          if (q.item !== 'BOOKINGS') return undefined;
          n += 1;
          // 막지 않는 구현이 끝없이 돌지 않게 다섯 번째부터 끝낸다(그러면 그 구현은 성공해 이 시험이 빨강이 된다)
          if (n > 5) return { rows: [], nextCursor: '' };
          return { rows: [bookingRow({ ...world().orders[0]!, orderId: `o-loop-${n}` })], nextCursor: 'c1' };
        },
      },
    });
    const e1 = await failureOf(sameCursor.uc.extract(input(['BOOKINGS'])));
    expect(e1).toBeInstanceOf(AuthorityExtractionFailed);
    expect(e1).toMatchObject({ result: 'source-error' });

    const dup = harness(world(), {
      pageOverride: {
        orders: (q, cursor) => {
          if (q.item !== 'BOOKINGS') return undefined;
          const row = bookingRow(world().orders[0]!);
          return cursor === '' ? { rows: [row], nextCursor: 'p2' } : { rows: [row], nextCursor: '' };
        },
      },
    });
    const e2 = await failureOf(dup.uc.extract(input(['BOOKINGS'])));
    expect(e2).toBeInstanceOf(AuthorityExtractionFailed);
    expect(e2).toMatchObject({ result: 'source-error' });

    // 양성 짝: 쪽 크기 2, 범위 안 다섯 행 → 쪽 셋('', '2', '4')을 다 부르고 다섯 행이 다 실린다
    const w = world();
    w.orders.push(order('o-t1-p1', T1, '2026-11-21T00:00:00.000Z'), order('o-t1-p2', T1, '2026-11-22T00:00:00.000Z'));
    const paged = harness(w, { pageSize: 2 });
    const s = await extractOk(paged.uc, input(['BOOKINGS']));
    expect(paged.f.orders.pages.filter((p) => p.q.item === 'BOOKINGS').map((p) => p.cursor)).toEqual(['', '2', '4']);
    expect(columnOf(sectionOf(s, '예매 내역'), '주문 ID').sort()).toEqual(['o-m1-in', 'o-t1-in', 'o-t1-p1', 'o-t1-p2', 'o-t4-in']);
  });

  test('C-T78 ① ⓒ 한 항목 행이 상한을 넘으면 뽑기 over-limit이고, 셈은 상한과 상관없이 센 값을 돌려주며 BUYER_INFO 셈은 예매자 칸 + 결제 메타다', async () => {
    const w = world();
    w.orders.push(order('o-t1-extra', T1, '2026-11-21T00:00:00.000Z'));
    const limited = harness(w, { rowLimit: 3 });
    const err = await failureOf(limited.uc.extract(input(['BOOKINGS'])));
    expect(err).toBeInstanceOf(AuthorityExtractionFailed);
    expect(err).toMatchObject({ result: 'over-limit', item: 'BOOKINGS' });
    // 예매자 칸 4(o-t1-extra 더함) + 결제 메타 2 = 6. 상한 3을 넘어도 자르지 않는다
    expect(await limited.uc.countRows(input(['BOOKINGS', 'BUYER_INFO']))).toEqual({ BOOKINGS: 4, BUYER_INFO: 6 });

    // 양성 짝: 상한과 같은 3행은 성공한다
    const exact = harness(world(), { rowLimit: 3 });
    const s = await extractOk(exact.uc, input(['BOOKINGS']));
    expect(sectionOf(s, '예매 내역').declaredRows).toBe(3);
  });

  test('C-T78 ① ⓓ 성공·실패 로그 어디에도 대상자 값·계정 ID·행 값·원천 오류 글이 없고, 성공 줄에 requestId·rows, 실패 줄에 result가 있다', async () => {
    const ok = harness();
    await ok.uc.countRows(input(ALL_ITEMS));
    const s = await extractOk(ok.uc, input(ALL_ITEMS));
    const totalRows = s.sections.reduce((n, x) => n + x.declaredRows, 0);
    expect(totalRows).toBe(16);
    const failing = harness(world(), { fail: { posts: new Error('CANARY-SOURCE-ERR 010-2222-3333 김예매') } });
    expect(await failureOf(failing.uc.extract(input(ALL_ITEMS)))).toMatchObject({ result: 'source-error' });

    expect(ok.log.entries).toEqual(expect.arrayContaining([expect.objectContaining({ obj: expect.objectContaining({ event: 'data-request-extract', requestId: REQ, rows: totalRows }) })]));
    expect(failing.log.entries).toEqual(expect.arrayContaining([expect.objectContaining({ obj: expect.objectContaining({ requestId: REQ, result: 'source-error' }) })]));

    const dump = JSON.stringify([...ok.log.entries, ...failing.log.entries]);
    const secrets = [
      T2_PHONE,
      digits(T2_PHONE),
      T3_EMAIL,
      T4_BOOKING,
      UNKNOWN_PHONE,
      ...S,
      X,
      '김예매',
      '이병합',
      '01055556666',
      'CANARY-BODY',
      '203.0.113.7',
      'o-t1-in',
      'CANARY-SOURCE-ERR',
    ];
    for (const secret of secrets) expect({ secret, found: dump.includes(secret) }).toEqual({ secret, found: false });
  });
});
