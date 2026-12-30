// 불변식 SQL 통합 시험(실제 PostgreSQL 18). 불변식마다 지켜짐과 깨짐을 본다(docs/verification.md §2.5, K2, K7, S-T2, J-T25, ADR-0106, ADR-0129 중간-043).
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { emptyRecords, type TestRecords } from '../src/records.js';
import { skipWarnings } from '../src/report.js';
import { runInvariantChecks, type CheckRun } from '../src/run.js';
import type { SourceName } from '../src/tables.js';
import { TABLES, startPostgres, type DbName, type PostgresServer } from './postgres.js';

let server: PostgresServer;
const db: Partial<Record<DbName, pg.Client>> = {};

beforeAll(async () => {
  server = await startPostgres();
  for (const name of ['purchase', 'payment', 'ticket', 'bare'] as const) {
    db[name] = new pg.Client({ connectionString: server.url(name) });
    await db[name]!.connect();
  }
});
afterAll(async () => {
  for (const c of Object.values(db)) await c?.end().catch(() => {});
  server?.stop();
});
beforeEach(async () => {
  for (const [name, tables] of Object.entries(TABLES)) await db[name as DbName]!.query(`TRUNCATE ${tables.join(', ')}`);
});

/** 시험 데이터 넣기(표·칸 이름은 시험 코드의 고정 값이다) */
async function ins(name: 'purchase' | 'payment' | 'ticket', table: string, row: Record<string, unknown>) {
  const keys = Object.keys(row);
  await db[name]!.query(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')})`, keys.map((k) => row[k]));
}

const AS_OF = '2026-11-02T11:00:00+09:00';
async function check(o: { records?: TestRecords | null; sources?: Array<'purchase' | 'payment' | 'ticket'>; payment?: DbName; asOf?: string; checkDb?: DbName; keep?: boolean } = {}) {
  const c = new pg.Client({ connectionString: server.url(o.checkDb ?? 'bare') });
  // 시험이 실패해 닫지 못한 연결이 컨테이너를 내릴 때 처리되지 않은 오류가 되지 않게
  c.on('error', () => {});
  await c.connect();
  const sources: Partial<Record<SourceName, pg.ClientBase>> = {};
  for (const s of o.sources ?? ['purchase', 'payment', 'ticket']) sources[s] = db[s === 'payment' ? (o.payment ?? 'payment') : s]!;
  const run = await runInvariantChecks({ check: c, sources, records: o.records === null ? undefined : (o.records ?? emptyRecords()), clock: { now: () => Date.parse(o.asOf ?? AS_OF) } });
  if (!o.keep) await c.end();
  return { run, client: c };
}
const res = (run: CheckRun, id: string) => run.results.find((r) => r.id === id)!;
const failed = (run: CheckRun) => run.results.filter((r) => r.result === 'FAIL').map((r) => r.id);

const EVENT = randomUUID();
const order = async (o: { account?: string; status?: string; amount?: number; event?: string } = {}) => {
  const id = randomUUID();
  await ins('purchase', 'purchase_order', { id, account_id: o.account ?? randomUUID(), event_id: o.event ?? EVENT, status: o.status ?? 'CONFIRMED', amount: o.amount ?? 10_000, buyer_name: '홍길동', buyer_phone: '010-0000-0000' });
  return id;
};
const event = (orderId: string, seq: number, to: string, at: string) => ins('purchase', 'order_event', { order_id: orderId, seq, to_status: to, occurred_at: at });
/** from_status까지 적는 주문 사건(P4 기준 시각은 마지막 입금 대기 뒤 첫 APPROVED 사건의 from_status로 가른다, W9-fix2 PRF-182) */
const eventFrom = (orderId: string, seq: number, from: string | null, to: string, at: string) => ins('purchase', 'order_event', { order_id: orderId, seq, from_status: from, to_status: to, occurred_at: at });
const payment = async (o: {
  orderId: string;
  status?: string;
  approvedAt?: string | null;
  amount?: number;
  pg?: string;
  event?: string | null;
  /** MERCH 결제는 purchase 주문이 없어 event_id가 null이다(픽스처 CHECK) */
  eventId?: string | null;
  orderKind?: 'TICKET' | 'MERCH';
  cancelledAmount?: number;
  failureCategory?: string | null;
}) => {
  const id = randomUUID();
  const orderKind = o.orderKind ?? 'TICKET';
  const eventId = o.eventId !== undefined ? o.eventId : o.event !== undefined ? o.event : orderKind === 'MERCH' ? null : EVENT;
  await ins('payment', 'payment', {
    id,
    order_id: o.orderId,
    order_kind: orderKind,
    event_id: eventId,
    pg: o.pg ?? 'SIMULATOR',
    amount: o.amount ?? 10_000,
    status: o.status ?? 'APPROVED',
    approved_at: o.approvedAt === undefined ? '2026-11-02T10:00:00+09:00' : o.approvedAt,
    cancelled_amount: o.cancelledAmount ?? 0,
    failure_category: o.failureCategory ?? null,
  });
  return id;
};
/** 취소 행(order_cancellation). 금액을 빼면 0이라 기존 시험 행 모양 그대로다 */
const cancellation = async (o: { orderId: string; status: string; refundAmount?: number; ticketId?: string | null }) => {
  const id = randomUUID();
  await ins('purchase', 'order_cancellation', { id, order_id: o.orderId, ticket_id: o.ticketId ?? randomUUID(), refund_amount: o.refundAmount ?? 0, status: o.status });
  return id;
};
/** 결제 사건(UNKNOWN 해소 기록 RESOLVED 등). P3는 RESOLVED가 있으면 그 시각을 시작 시각의 늦은 쪽으로 쓴다 */
const paymentEvent = (paymentId: string, seq: number, type: string, at: string) =>
  ins('payment', 'payment_event', { payment_id: paymentId, seq, type, occurred_at: at });
const NEAR_AS_OF = '2026-11-02T10:59:30+09:00';
/** 시험 기록 pg_charge 한 건. 승인 시각은 기본으로 as_of 60초 안이라 P6이 시간 경과로 실패하지 않는다(P6이 세는 것은 10:00승인뿐) */
const pgCharge = (o: { orderRef: string; pg?: 'TOSS' | 'PORTONE' | 'SIMULATOR'; amount?: number; approvedAt?: string | null; canceledAmount?: number }): TestRecords['pg_charge'][number] => ({
  pg: o.pg ?? 'SIMULATOR',
  payment_ref: randomUUID(),
  order_ref: o.orderRef,
  amount: o.amount ?? 100_000,
  status: 'DONE',
  approved_at: o.approvedAt === undefined ? NEAR_AS_OF : o.approvedAt,
  canceled_amount: o.canceledAmount ?? 0,
});

describe('원본·기록이 없을 때', () => {
  it('비어 있으면 21개가 모두 PASS다', async () => {
    const { run } = await check();
    expect(run.results.map((r) => r.id)).toEqual(['Q1', 'Q2', 'S1', 'S2', 'S3', 'S4', 'P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8', 'P9', 'P10', 'M1', 'M2', 'M3', 'M4', 'M5']);
    expect(run.results.every((r) => r.result === 'PASS')).toBe(true);
  });

  it('기록이 없으면 기록을 쓰는 불변식만 SKIPPED다', async () => {
    const { run } = await check({ records: null });
    expect(run.results.filter((r) => r.result === 'SKIPPED').map((r) => r.id)).toEqual(['Q1', 'Q2', 'P2', 'P6', 'P8']);
    expect(res(run, 'Q1').reason).toMatch(/기록/);
  });

  it('ticket 원본이 없으면 S3·P5가 SKIPPED다', async () => {
    const { run } = await check({ sources: ['purchase', 'payment'] });
    expect(run.results.filter((r) => r.result === 'SKIPPED').map((r) => r.id)).toEqual(['S3', 'P5']);
    expect(res(run, 'S3').reason).toMatch(/ticket/);
  });

  it('원본 DB에 표가 없으면 그 표를 쓰는 불변식이 SKIPPED다', async () => {
    const { run } = await check({ payment: 'bare' });
    expect(run.results.filter((r) => r.result === 'SKIPPED').map((r) => r.id)).toEqual(['P1', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8', 'P9', 'M1', 'M2', 'M3', 'M4', 'M5']);
    expect(res(run, 'M4').reason).toMatch(/statement_source/);
  });

  // docs/verification.md §2.5 '건너뜀(SKIPPED)을 드러내기' ②: 까닭을 셋으로 나누고, 붙은 원본에 표가 없는 것만 경고한다(FIX-invariant-m3)
  it('J-T24 ③ M3 붙은 원본에 표가 없으면 skip이 table과 없는 표 이름이고 경고에 들며, 원본을 주지 않은 것(source)과 기록이 없는 것(records)은 경고에 없다', async () => {
    const { run } = await check({ payment: 'bare', records: null, sources: ['purchase', 'payment'] });
    expect(res(run, 'M3').skip).toEqual({ kind: 'table', names: ['partner_receivable', 'receivable_movement'] });
    expect(res(run, 'M3').reason).toBe('원본에 표 없음: partner_receivable, receivable_movement');
    expect(res(run, 'P3').skip).toEqual({ kind: 'table', names: ['payment', 'payment_event', 'payment_cancel'] });
    expect(res(run, 'S3').skip).toEqual({ kind: 'source', names: ['ticket'] });
    expect(res(run, 'P5').skip).toEqual({ kind: 'source', names: ['ticket'] });
    expect(res(run, 'Q1').skip).toEqual({ kind: 'records', names: [] });
    expect(res(run, 'P6').skip).toEqual({ kind: 'records', names: [] });
    expect(res(run, 'P7').skip).toEqual({ kind: 'table', names: ['payment'] });
    expect(res(run, 'P8').skip).toEqual({ kind: 'records', names: [] });
    // 세어진 불변식에는 skip이 없다
    expect(res(run, 'S1').skip).toBeUndefined();
    expect(res(run, 'S1').result).toBe('PASS');
    const w = (id: string, names: string) => `경고: ${id} 원본(payment)에 붙었는데 표가 없다: ${names} — 기능이 아직 없거나 표 이름이 docs/data.md와 다르다`;
    expect(skipWarnings(run.results)).toEqual([
      w('P1', 'payment'),
      w('P3', 'payment, payment_event, payment_cancel'),
      w('P4', 'payment'),
      w('P7', 'payment'),
      w('P9', 'payment, payment_event'),
      w('M1', 'settlement_statement, payout'),
      w('M2', 'settlement_statement, payout'),
      w('M3', 'partner_receivable, receivable_movement'),
      w('M4', 'settlement_statement, statement_source'),
      w('M5', 'settlement_statement, statement_source, payment, reconciliation_run'),
    ]);
    // 같은 실행의 SKIPPED는 열일곱(기록 Q1·Q2·P2·P6·P8, 원본 S3·P5, 표 P1·P3·P4·P7·P9·M1~M5)이고 경고는 표 까닭 열뿐이다
    expect(run.results.filter((r) => r.result === 'SKIPPED').map((r) => r.id)).toEqual(['Q1', 'Q2', 'S3', 'P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8', 'P9', 'M1', 'M2', 'M3', 'M4', 'M5']);
  });
});

describe('원본을 바꾸지 않는다([ASVS v5.0.0-13.2.2]·[ASVS v5.0.0-14.2.6])', () => {
  it('purchase DB를 검사 DB로 써도 원본 행이 그대로이고 임시 표가 남지 않으며 개인정보 칸을 읽지 않는다 [ASVS v5.0.0-14.1.1]', async () => {
    const acct = randomUUID();
    const o1 = await order({ account: acct });
    await ins('purchase', 'purchase_quota', { account_id: acct, event_id: EVENT, used: 1, limit_count: 4 });
    await ins('purchase', 'seat_sale', { event_id: EVENT, seat_id: randomUUID(), order_id: o1, status: 'SOLD' });
    const tablesBefore = (await db.purchase!.query("SELECT count(*)::int AS n FROM pg_tables WHERE schemaname = 'public'")).rows[0].n;
    const { run, client } = await check({ checkDb: 'purchase', keep: true });
    expect(failed(run)).toEqual([]);
    const cols = (await client.query('SELECT * FROM pg_temp.purchase_order LIMIT 0')).fields.map((f) => f.name);
    expect(cols).not.toContain('buyer_name');
    expect(cols).not.toContain('buyer_phone');
    await client.end();
    expect((await db.purchase!.query('SELECT count(*)::int AS n FROM seat_sale')).rows[0].n).toBe(1);
    expect((await db.purchase!.query("SELECT count(*)::int AS n FROM pg_tables WHERE schemaname = 'public'")).rows[0].n).toBe(tablesBefore);
    // 연결을 닫은 서버 프로세스가 임시 표를 지우는 데 잠깐 걸린다
    let temp = -1;
    for (let i = 0; i < 40 && temp !== 0; i++) {
      temp = (await db.purchase!.query("SELECT count(*)::int AS n FROM pg_tables WHERE schemaname LIKE 'pg_temp%'")).rows[0].n;
      if (temp !== 0) await new Promise((r) => setTimeout(r, 50));
    }
    expect(temp).toBe(0);
  });
});

describe('같은 연결 객체', () => {
  it('검사 연결을 원본으로도 넘기면 거절한다(원본 읽기가 임시 표를 읽어 위반을 놓친다)', async () => {
    await ins('purchase', 'seat_sale', { event_id: EVENT, seat_id: randomUUID(), order_id: await order(), status: 'SOLD' });
    const c = new pg.Client({ connectionString: server.url('purchase') });
    c.on('error', () => {});
    await c.connect();
    try {
      await expect(runInvariantChecks({ check: c, sources: { purchase: c }, records: emptyRecords() })).rejects.toThrow(/같은 연결/);
    } finally {
      await c.end();
    }
  });
});

describe('대기열(기록, 결과 모름은 위반을 확정하지 않는다)', () => {
  const at = (s: string) => `2026-11-02T10:00:${s}+09:00`;
  const op = (o: Partial<TestRecords['queue_admit'][number]>) => ({ event_id: EVENT, account_ref: 'a1', request_id: randomUUID(), result: 'ok' as const, seq: 1, generation: 1, started_at: at('00'), ended_at: at('01'), ...o });

  it('Q1 차례 전 입장: 끝난 때까지 본 serving보다 큰 순번이 성공으로 입장', async () => {
    const records = emptyRecords();
    records.queue_serving.push({ event_id: EVENT, serving: 100, observed_at: at('05') }, { event_id: EVENT, serving: 200, observed_at: at('30') });
    records.queue_admit.push(
      op({ seq: 100, started_at: at('06'), ended_at: at('07') }),
      op({ seq: 101, account_ref: 'a2', started_at: at('06'), ended_at: at('07') }),
      op({ seq: 150, account_ref: 'a3', result: 'unknown', started_at: at('06'), ended_at: at('07') }),
      op({ seq: 150, account_ref: 'a4', started_at: at('31'), ended_at: at('32') }),
      op({ seq: 1, account_ref: 'a5', started_at: at('01'), ended_at: at('02') }),
    );
    const { run } = await check({ records });
    expect(res(run, 'Q1')).toMatchObject({ violations: 2, unknown: 1, result: 'FAIL' });
    expect(res(run, 'Q1').details.map((d) => d.subject).sort()).toEqual([`${EVENT}:1`, `${EVENT}:101`]);
    // 위반 행의 시각도 KST로 쓴다(검사 연결의 시간대가 무엇이든)
    expect(res(run, 'Q1').details.every((d) => /ended_at=2026-11-02 10:00:0[27]\+09$/.test(d.detail))).toBe(true);
  });

  it('PRF215_재확인9_v1 serving 1초 칸 기록을 실행 도구의 변환 그대로(servingLogFromZset → servingRecords → 기록 파일) Q1에 넣으면 칸 값 + 1 순번 입장은 위반이고 칸 값 이하는 아니다', async () => {
    // 실행 도구 쪽 변환(loadtest/runner/v1.mjs·results.mjs, lib/records.mjs)을 그대로 불러 기록 파일 글을 만들고, 검사기의 기록 읽기(parseRecords)와 Q1 SQL로 판정한다
    const root = new URL('../../../loadtest/', import.meta.url);
    const { servingLogFromZset } = (await import(new URL('runner/v1.mjs', root).href)) as { servingLogFromZset: (raw: unknown) => { atMs: number; serving: number }[] };
    const { servingRecords } = (await import(new URL('runner/results.mjs', root).href)) as { servingRecords: (e: string, log: { atMs: number; serving: number }[]) => string[] };
    const { queueOpRecord } = (await import(new URL('lib/records.mjs', root).href)) as { queueOpRecord: (kind: string, o: Record<string, unknown>) => Record<string, unknown> };
    const { parseRecords } = await import('../src/records.js');
    const slot = 1_794_302_809; // 이 초 칸의 마지막 serving 6, 다음 칸 36
    const lines = servingRecords(EVENT, servingLogFromZset([String(slot), '6', String(slot + 1), '36']));
    const admit = (account: string, seqNo: number, endedMs: number) =>
      JSON.stringify(queueOpRecord('queue_admit', { eventId: EVENT, accountRef: account, requestId: `adm-${account}`, result: 'ok', seq: seqNo, generation: 1, startedMs: endedMs - 5, endedMs }));
    lines.push(
      admit('a7', 7, slot * 1000 + 500), // 칸 값 + 1: 같은 칸 안에서도 위반
      admit('a6', 6, slot * 1000 + 500), // 칸 값: 위반 아님
      admit('a36', 36, (slot + 1) * 1000 + 1), // 다음 칸 값, 그 칸 시작 뒤: 위반 아님(같은 초 안의 이른 입장은 놓친다)
      admit('a37', 37, (slot + 1) * 1000 + 900), // 다음 칸 값 + 1: 위반
    );
    const records = parseRecords(`${lines.join('\n')}\n`);
    const { run } = await check({ records });
    expect(res(run, 'Q1')).toMatchObject({ violations: 2, result: 'FAIL' });
    expect(res(run, 'Q1').details.map((d) => d.subject).sort()).toEqual([`${EVENT}:37`, `${EVENT}:7`].sort());
  });

  it('Q2 같은 세대 순번 중복: 다른 사람 둘이 성공으로 받으면 위반, 하나가 결과 모름이면 아님', async () => {
    const records = emptyRecords();
    records.queue_entry.push(op({ seq: 7 }), op({ seq: 7, account_ref: 'a2', result: 'unknown' }), op({ seq: 7, request_id: 'retry' }), op({ seq: 7, generation: 2, account_ref: 'a3' }));
    let r = (await check({ records })).run;
    expect(res(r, 'Q2')).toMatchObject({ violations: 0, unknown: 1, result: 'PASS' });
    records.queue_entry.push(op({ seq: 7, account_ref: 'a4' }));
    r = (await check({ records })).run;
    expect(res(r, 'Q2')).toMatchObject({ violations: 1, result: 'FAIL' });
    expect(res(r, 'Q2').details[0]!.subject).toBe(`${EVENT}:1:7`);
  });
});

describe('좌석(K2, S-T2)', () => {
  it('S1 오버셀: 한 좌석에 PENDING과 SOLD가 함께 있으면 위반, RETURNED는 세지 않는다 [ASVS v5.0.0-2.3.4]', async () => {
    const seat = randomUUID();
    await ins('purchase', 'seat_sale', { event_id: EVENT, seat_id: seat, order_id: await order(), status: 'SOLD' });
    await ins('purchase', 'seat_sale', { event_id: EVENT, seat_id: seat, order_id: await order(), status: 'RETURNED' });
    expect(res((await check()).run, 'S1').violations).toBe(0);
    await ins('purchase', 'seat_sale', { event_id: EVENT, seat_id: seat, order_id: await order(), status: 'PENDING' });
    expect(res((await check()).run, 'S1')).toMatchObject({ violations: 1, result: 'FAIL' });
  });

  it('S2 판매 대상 좌석 수 초과', async () => {
    await ins('purchase', 'event_sale', { event_id: EVENT, sellable_seats: 2 });
    for (let i = 0; i < 2; i++) await ins('purchase', 'seat_sale', { event_id: EVENT, seat_id: randomUUID(), order_id: await order(), status: 'SOLD' });
    expect(res((await check()).run, 'S2').violations).toBe(0);
    await ins('purchase', 'seat_sale', { event_id: EVENT, seat_id: randomUUID(), order_id: await order(), status: 'PENDING' });
    expect(res((await check()).run, 'S2')).toMatchObject({ violations: 1, details: [{ subject: EVENT, detail: 'active=3 sellable=2' }] });
  });

  it('S3 한 좌석에 유효 티켓 둘', async () => {
    const seat = randomUUID();
    const t = (status: string) => ins('ticket', 'ticket', { id: randomUUID(), account_id: randomUUID(), payer_account_id: randomUUID(), event_id: EVENT, seat_id: seat, status });
    await t('ACTIVE');
    await t('REFUNDED');
    await ins('ticket', 'ticket', { id: randomUUID(), account_id: randomUUID(), payer_account_id: randomUUID(), event_id: EVENT, seat_id: null, status: 'ACTIVE' });
    expect(res((await check()).run, 'S3').violations).toBe(0);
    await t('TRANSFER_PENDING');
    expect(res((await check()).run, 'S3').violations).toBe(1);
  });

  it('S4 1인 한도 초과: 한도 2매에 활성 판매 3석, 한도 행 없는 판매도 위반', async () => {
    const acct = randomUUID();
    await ins('purchase', 'purchase_quota', { account_id: acct, event_id: EVENT, used: 3, limit_count: 2 });
    const o1 = await order({ account: acct });
    const o2 = await order({ account: acct });
    await ins('purchase', 'seat_sale', { event_id: EVENT, seat_id: randomUUID(), order_id: o1, status: 'SOLD' });
    await ins('purchase', 'seat_sale', { event_id: EVENT, seat_id: randomUUID(), order_id: o1, status: 'SOLD' });
    await ins('purchase', 'seat_sale', { event_id: EVENT, seat_id: randomUUID(), order_id: o2, status: 'RETURNED' });
    expect(res((await check()).run, 'S4').violations).toBe(0);
    await ins('purchase', 'seat_sale', { event_id: EVENT, seat_id: randomUUID(), order_id: o2, status: 'PENDING' });
    expect(res((await check()).run, 'S4')).toMatchObject({ violations: 1, details: [{ subject: `${acct}:${EVENT}`, detail: 'seats=3 limit=2' }] });
    await ins('purchase', 'seat_sale', { event_id: EVENT, seat_id: randomUUID(), order_id: await order(), status: 'SOLD' });
    expect(res((await check()).run, 'S4').violations).toBe(2);
  });
});

describe('결제(K7, NFR-005·006, ADR-0106)', () => {
  it('P1 결제 원장에 한 주문의 승인 둘', async () => {
    const o = await order();
    await payment({ orderId: o });
    await payment({ orderId: o, status: 'FAILED', approvedAt: null });
    expect(res((await check()).run, 'P1').violations).toBe(0);
    await payment({ orderId: o, status: 'CANCELED' });
    expect(res((await check()).run, 'P1').violations).toBe(1);
  });

  it('P2 결제사 원장에서 한 주문의 승인 둘(포트원 pay- 접두어를 벗긴다)', async () => {
    const o = randomUUID();
    const records = emptyRecords();
    const charge = (pgName: 'SIMULATOR' | 'PORTONE', ref: string, approved: string | null) => ({ pg: pgName, payment_ref: randomUUID(), order_ref: ref, amount: 10_000, status: 'DONE', approved_at: approved, canceled_amount: 0 });
    records.pg_charge.push(charge('SIMULATOR', o, '2026-11-02T10:00:00+09:00'), charge('SIMULATOR', o, null));
    expect(res((await check({ records })).run, 'P2').violations).toBe(0);
    records.pg_charge.push(charge('PORTONE', `pay-${o}`, '2026-11-02T10:00:03+09:00'));
    expect(res((await check({ records })).run, 'P2')).toMatchObject({ violations: 1, details: [{ subject: o }] });
  });

  it('P3 승인 뒤 60초 안에 큐 등록(주문 APPROVED·CONFIRMED)이 없다', async () => {
    const late = await order();
    await payment({ orderId: late });
    await event(late, 1, 'APPROVED', '2026-11-02T10:01:05+09:00');
    const ok = await order();
    await payment({ orderId: ok });
    await event(ok, 1, 'APPROVED', '2026-11-02T10:00:30+09:00');
    const canceled = await order({ status: 'FAILED' });
    const cp = await payment({ orderId: canceled, status: 'CANCELED' });
    await ins('payment', 'payment_cancel', { id: randomUUID(), payment_id: cp, amount: 10_000, status: 'CANCELED', canceled_at: '2026-11-02T10:00:30+09:00' });
    const missing = await order({ status: 'APPROVED' });
    await payment({ orderId: missing });
    let r = (await check()).run;
    expect(res(r, 'P3').details.map((d) => d.subject).sort()).toEqual([late, missing].sort());
    // 승인 뒤 60초가 아직 안 지났으면 없는 등록을 위반으로 보지 않는다
    r = (await check({ asOf: '2026-11-02T10:00:45+09:00' })).run;
    expect(res(r, 'P3').details.map((d) => d.subject)).toEqual([late]);
  });

  it('P-T56 ⑥ ADR-0299 결정 1_굿즈·부가 상품 결제(원장 order_kind MERCH, event_id NULL)는 purchase 주문·발권이 없어도 P3·P4 위반이 아니고, 같은 때의 티켓 결제 위반은 그대로 센다', async () => {
    // 굿즈 주문은 core-svc shop 주문이라 purchase DB에 주문·주문 사건이 없고 발권하지 않는다(ADR-0299 결정 1, ADR-0300)
    const merchOrder = randomUUID();
    await ins('payment', 'payment', { id: randomUUID(), order_id: merchOrder, order_kind: 'MERCH', event_id: null, pg: 'SIMULATOR', amount: 47_000, status: 'APPROVED', approved_at: '2026-11-02T10:00:00+09:00' });
    const missing = await order({ status: 'APPROVED' });
    await payment({ orderId: missing });
    const r = (await check()).run;
    expect(res(r, 'P3').details.map((d) => d.subject)).toEqual([missing]);
    expect(res(r, 'P4').details.map((d) => d.subject)).toEqual([]);
  });

  it('P-T56 ⑥ ADR-0299 결정 1_P4는 TICKET 결제만 본다: 같은 주문 ID의 사건이 섞여 굿즈 승인 결제가 발권 기한 30분을 넘긴 꼴이어도 P4 위반 0이고, 같은 때 기한을 넘긴 티켓 결제는 위반 1이다', async () => {
    // 굿즈 결제(원장 order_kind MERCH)는 발권 대상이 아니다(docs/verification.md §2.5 'P3·P4는 TICKET만'). 사건 사본이 섞인 경우에도 order_kind로 거른다
    const merchOrder = randomUUID();
    await ins('payment', 'payment', { id: randomUUID(), order_id: merchOrder, order_kind: 'MERCH', event_id: null, pg: 'SIMULATOR', amount: 47_000, status: 'APPROVED', approved_at: '2026-11-02T10:00:00+09:00' });
    await event(merchOrder, 1, 'APPROVED', '2026-11-02T10:00:05+09:00');
    await event(merchOrder, 2, 'CONFIRMED', '2026-11-02T10:31:00+09:00');
    const late = await order();
    await payment({ orderId: late });
    await event(late, 1, 'APPROVED', '2026-11-02T10:00:05+09:00');
    await event(late, 2, 'CONFIRMED', '2026-11-02T10:31:00+09:00');
    const r = (await check()).run;
    expect(res(r, 'P4').details.map((d) => d.subject)).toEqual([late]);
  });

  it('P3 시작 시각은 결제사 승인과 결과 모름 해소 가운데 늦은 쪽이다', async () => {
    const approvedAt = '2026-11-02T10:00:00+09:00';
    const passed = await order();
    const passedPayment = await payment({ orderId: passed, approvedAt });
    // 승인 T, 원장이 T+81초에 앎, 주문이 T+100초에 APPROVED → 늦은 쪽(T+81)+60초 안이라 통과
    await paymentEvent(passedPayment, 2, 'RESOLVED', '2026-11-02T10:01:21+09:00');
    await event(passed, 1, 'APPROVED', '2026-11-02T10:01:40+09:00');
    const failed = await order();
    const failedPayment = await payment({ orderId: failed, approvedAt });
    // 원장이 안 뒤( T+81초 ) 60초를 넘겨 T+142초에 APPROVED → 실패
    await paymentEvent(failedPayment, 2, 'RESOLVED', '2026-11-02T10:01:21+09:00');
    await event(failed, 1, 'APPROVED', '2026-11-02T10:02:22+09:00');
    const r = (await check()).run;
    expect(res(r, 'P3').details.map((d) => d.subject)).toEqual([failed]);
  });

  it('P4 승인 뒤 30분 안에 발권·보상으로 끝나지 않음, 기한이 지난 발권 큐 행', async () => {
    const late = await order();
    await payment({ orderId: late });
    await event(late, 1, 'APPROVED', '2026-11-02T10:00:05+09:00');
    await event(late, 2, 'CONFIRMED', '2026-11-02T10:31:00+09:00');
    const ok = await order();
    await payment({ orderId: ok });
    await event(ok, 1, 'APPROVED', '2026-11-02T10:00:05+09:00');
    await event(ok, 2, 'CONFIRMED', '2026-11-02T10:29:00+09:00');
    const waiting = await order({ status: 'APPROVED' });
    await payment({ orderId: waiting, approvedAt: '2026-11-02T10:40:00+09:00' });
    await event(waiting, 1, 'APPROVED', '2026-11-02T10:40:02+09:00');
    await ins('purchase', 'ticket_issue_job', { order_id: waiting, event_id: EVENT, issue_due_at: '2026-11-02T11:10:00+09:00', created_at: '2026-11-02T10:40:02+09:00' });
    let r = (await check()).run;
    expect(res(r, 'P4').details.map((d) => d.subject)).toEqual([late]);
    r = (await check({ asOf: '2026-11-02T11:10:01+09:00' })).run;
    expect(res(r, 'P4').details.map((d) => d.subject).sort()).toEqual([late, waiting].sort());
  });

  it('P3 P-T36 ④_입금 오류로 되돌린 뒤 다시 들어온 승인은 마지막 입금 대기 뒤의 사건만 본다', async () => {
    const missing = await order({ status: 'AWAITING_DEPOSIT' });
    await payment({ orderId: missing, approvedAt: '2026-11-02T11:00:00+09:00' });
    await event(missing, 1, 'APPROVED', '2026-11-02T10:00:05+09:00');
    await event(missing, 2, 'CONFIRMED', '2026-11-02T10:00:06+09:00');
    await event(missing, 3, 'AWAITING_DEPOSIT', '2026-11-02T10:30:00+09:00');
    const ok = await order();
    await payment({ orderId: ok, approvedAt: '2026-11-02T11:00:00+09:00' });
    await event(ok, 1, 'APPROVED', '2026-11-02T10:00:05+09:00');
    await event(ok, 2, 'CONFIRMED', '2026-11-02T10:00:06+09:00');
    await event(ok, 3, 'AWAITING_DEPOSIT', '2026-11-02T10:30:00+09:00');
    await event(ok, 4, 'APPROVED', '2026-11-02T11:00:05+09:00');
    const r = (await check({ asOf: '2026-11-02T11:02:00+09:00' })).run;
    expect(res(r, 'P3').details.map((d) => d.subject)).toEqual([missing]);
  });

  it('P4 P-T36 ④_다시 들어온 승인의 발권 기한은 첫 CONFIRMED로 덮이지 않는다', async () => {
    const stuck = await order({ status: 'APPROVED' });
    await payment({ orderId: stuck, approvedAt: '2026-11-02T11:00:00+09:00' });
    await event(stuck, 1, 'APPROVED', '2026-11-02T10:00:05+09:00');
    await event(stuck, 2, 'CONFIRMED', '2026-11-02T10:00:06+09:00');
    await event(stuck, 3, 'AWAITING_DEPOSIT', '2026-11-02T10:30:00+09:00');
    await event(stuck, 4, 'APPROVED', '2026-11-02T11:00:05+09:00');
    const done = await order();
    await payment({ orderId: done, approvedAt: '2026-11-02T11:00:00+09:00' });
    await event(done, 1, 'APPROVED', '2026-11-02T10:00:05+09:00');
    await event(done, 2, 'CONFIRMED', '2026-11-02T10:00:06+09:00');
    await event(done, 3, 'AWAITING_DEPOSIT', '2026-11-02T10:30:00+09:00');
    await event(done, 4, 'APPROVED', '2026-11-02T11:00:05+09:00');
    await event(done, 5, 'CONFIRMED', '2026-11-02T11:10:00+09:00');
    const r = (await check({ asOf: '2026-11-02T11:40:00+09:00' })).run;
    expect(res(r, 'P4').details.map((d) => d.subject)).toEqual([stuck]);
  });

  // 정본: docs/verification.md §2.5 '판정'·'검사기'(W9-fix2 PRF-182), docs/features/payment.md §2 '승인 트랜잭션'·'입금 확인의 첫 구현'.
  // 기준 = 마지막 입금 대기 뒤 첫 APPROVED 사건이 UNKNOWN(T13)·AWAITING_DEPOSIT(T16)에서 왔으면 greatest(approved_at, 그 사건 시각), 그 밖(T9)이면 approved_at. 기한 = 기준 + 30분
  it('PRF-182 P4 결과 모름을 늦게 푼 주문(T13)의 발권 기한은 반영 시각 + 30분이다', async () => {
    const approvedAt = '2026-11-02T10:00:00+09:00';
    // 결제사 승인 T, 결과 모름 진입 T+1초, 조회로 풀어 반영 T+40분(10:40) → 기한 11:10
    const t13 = async (o: { status?: string; confirmedAt?: string }) => {
      const id = await order({ status: o.status ?? 'CONFIRMED' });
      const pay = await payment({ orderId: id, approvedAt });
      await paymentEvent(pay, 2, 'RESOLVED', '2026-11-02T10:40:00+09:00');
      await eventFrom(id, 1, 'CREATED', 'RESERVED', '2026-11-02T09:59:50+09:00');
      await eventFrom(id, 2, 'RESERVED', 'UNKNOWN', '2026-11-02T10:00:01+09:00');
      await eventFrom(id, 3, 'UNKNOWN', 'APPROVED', '2026-11-02T10:40:00+09:00');
      if (o.confirmedAt !== undefined) await eventFrom(id, 4, 'APPROVED', 'CONFIRMED', o.confirmedAt);
      return id;
    };
    const ok = await t13({ confirmedAt: '2026-11-02T10:55:00+09:00' });
    const edge = await t13({ confirmedAt: '2026-11-02T11:10:00.000+09:00' });
    const over = await t13({ confirmedAt: '2026-11-02T11:10:00.001+09:00' });
    const waiting = await t13({ status: 'APPROVED' });
    // 반영 + 29분: 끝나지 않은 주문은 아직 기한 안이다. 승인 + 30분(10:30)으로 재면 넷 다 위반이 된다
    let r = (await check({ asOf: '2026-11-02T11:09:00+09:00' })).run;
    expect(res(r, 'P4').details.map((d) => d.subject)).toEqual([over]);
    expect(res(r, 'P4').details[0]!.detail).toContain('base_at=');
    // 반영 + 31분: 끝나지 않은 주문도 위반이다
    r = (await check({ asOf: '2026-11-02T11:11:00+09:00' })).run;
    expect(res(r, 'P4').details.map((d) => d.subject).sort()).toEqual([over, waiting].sort());
    expect([ok, edge].some((o) => res(r, 'P4').details.some((d) => d.subject === o))).toBe(false);
  });

  it('PRF-182 P4 입금 대기에서 온 승인(T16)도 반영 시각 기준이다', async () => {
    const approvedAt = '2026-11-02T10:00:00+09:00';
    // 입금 확인(결제사 승인 T)을 purchase-svc가 T+20분에 반영(AWAITING_DEPOSIT → APPROVED), 발권은 반영 + 25분(T+45분)
    const id = await order();
    await payment({ orderId: id, approvedAt });
    await eventFrom(id, 1, 'RESERVED', 'AWAITING_DEPOSIT', '2026-11-02T09:50:00+09:00');
    await eventFrom(id, 2, 'AWAITING_DEPOSIT', 'APPROVED', '2026-11-02T10:20:00+09:00');
    await eventFrom(id, 3, 'APPROVED', 'CONFIRMED', '2026-11-02T10:45:00+09:00');
    const r = (await check({ asOf: '2026-11-02T11:00:00+09:00' })).run;
    expect(res(r, 'P4').details).toEqual([]);
  });

  it('PRF-182 P4 바로 승인(T9)은 지금처럼 결제사 승인 시각 기준이다', async () => {
    // 승인 T, 반영(RESERVED → APPROVED) T+50초, 발권 T+30분+10초 → 승인 + 30분을 넘어 위반이다(반영 기준이면 T+30분 50초까지라 위반이 아니게 된다)
    const id = await order();
    await payment({ orderId: id, approvedAt: '2026-11-02T10:00:00+09:00' });
    await eventFrom(id, 1, 'RESERVED', 'APPROVED', '2026-11-02T10:00:50+09:00');
    await eventFrom(id, 2, 'APPROVED', 'CONFIRMED', '2026-11-02T10:30:10+09:00');
    const r = (await check()).run;
    expect(res(r, 'P4').details.map((d) => d.subject)).toEqual([id]);
  });

  it('P5 살아 있는 승인이 없는 유효 티켓(결제 취소, 주문 없음, 환불된 취소)', async () => {
    const mk = async (payStatus: string) => {
      const o = await order();
      await payment({ orderId: o, status: payStatus });
      const t = randomUUID();
      await ins('purchase', 'order_item', { order_id: o, line_no: 1, seat_id: randomUUID(), ticket_id: t });
      await ins('ticket', 'ticket', { id: t, account_id: randomUUID(), payer_account_id: randomUUID(), event_id: EVENT, seat_id: randomUUID(), status: 'ACTIVE' });
      return { o, t };
    };
    await mk('APPROVED');
    const partial = await mk('PARTIAL_CANCELED');
    const voided = await mk('CANCELED');
    // 환불된 티켓은 유효 티켓이 아니라 세지 않는다
    await ins('ticket', 'ticket', { id: randomUUID(), account_id: randomUUID(), payer_account_id: randomUUID(), event_id: EVENT, seat_id: randomUUID(), status: 'REFUNDED' });
    expect(res((await check()).run, 'P5').details.map((d) => d.subject)).toEqual([voided.t]);
    const orphan = randomUUID();
    await ins('ticket', 'ticket', { id: orphan, account_id: randomUUID(), payer_account_id: randomUUID(), event_id: EVENT, seat_id: randomUUID(), status: 'ISSUED' });
    await ins('purchase', 'order_cancellation', { id: randomUUID(), order_id: partial.o, ticket_id: partial.t, status: 'REFUNDED' });
    expect(res((await check()).run, 'P5').details.map((d) => d.subject).sort()).toEqual([voided.t, orphan, partial.t].sort());
  });

  it('P6 결제사가 승인했는데 결제 원장이 모르는 결제(승인 뒤 60초가 지난 것만)', async () => {
    const known = await order();
    await payment({ orderId: known });
    const records = emptyRecords();
    const charge = (ref: string, approved: string, canceled = 0) => ({ pg: 'SIMULATOR' as const, payment_ref: `tsim_${ref.slice(0, 8)}`, order_ref: ref, amount: 10_000, status: 'DONE', approved_at: approved, canceled_amount: canceled });
    const lost = randomUUID();
    const recent = randomUUID();
    records.pg_charge.push(charge(known, '2026-11-02T10:00:00+09:00'), charge(lost, '2026-11-02T10:00:00+09:00'), charge(recent, '2026-11-02T10:59:30+09:00'), charge(randomUUID(), '2026-11-02T10:00:00+09:00', 10_000));
    expect(res((await check({ records })).run, 'P6').details.map((d) => d.subject)).toEqual([`SIMULATOR:tsim_${lost.slice(0, 8)}`]);
  });
});

// P7·P8 환불 돈 불변식(docs/review/plans/FIX-invariant-p7-refund-2026-12-18.md §4·§7, 소유자 결정 D18-3).
// 새 시험은 서로의 소음이 끼지 않게 씨앗을 맞춘다: 결제 승인과 결제사 기록은 as_of(11:00) 60초 안(10:59:30)이라 P3·P6이 시간 경과로 실패하지 않고,
// P7 시험은 원장 누적 취소액과 같은 canceled_amount의 승인 기록을, P8 시험은 원장 누적 취소액과 같은 금액의 REFUNDED 취소 행(또는 MERCH 결제)을 함께 둔다.
describe('환불(K7, D18-3, P7·P8)', () => {
  it('P7 환불 불일치: VOIDED가 아닌 취소 행 합과 REFUNDED 행 합이 결제 원장 누적 취소액과 같으면 통과한다', async () => {
    const full = await order({ status: 'REFUNDED', amount: 100_000 });
    await cancellation({ orderId: full, status: 'REFUNDED', refundAmount: 100_000 });
    await payment({ orderId: full, amount: 100_000, approvedAt: NEAR_AS_OF, cancelledAmount: 100_000 });
    const partial = await order({ status: 'PARTIALLY_REFUNDED', amount: 100_000 });
    await cancellation({ orderId: partial, status: 'REFUNDED', refundAmount: 30_000 });
    await cancellation({ orderId: partial, status: 'REFUND_PENDING', refundAmount: 20_000 });
    await payment({ orderId: partial, amount: 100_000, approvedAt: NEAR_AS_OF, cancelledAmount: 50_000 });
    const records = emptyRecords();
    records.pg_charge.push(
      pgCharge({ orderRef: full, amount: 100_000, canceledAmount: 100_000 }),
      pgCharge({ orderRef: partial, amount: 100_000, canceledAmount: 50_000 }),
    );
    const { run } = await check({ records });
    expect(res(run, 'P7')).toMatchObject({ result: 'PASS', violations: 0, details: [] });
    expect(res(run, 'P8')).toMatchObject({ result: 'PASS', violations: 0, details: [] });
  });

  it('P7 이중 환불: 결제 원장 누적 취소액이 VOIDED가 아닌 취소 행 합보다 크면 위반이다', async () => {
    const o = await order({ status: 'REFUNDED', amount: 200_000 });
    await cancellation({ orderId: o, status: 'REFUNDED', refundAmount: 100_000 });
    await payment({ orderId: o, amount: 200_000, approvedAt: NEAR_AS_OF, cancelledAmount: 150_000 });
    const records = emptyRecords();
    records.pg_charge.push(pgCharge({ orderRef: o, amount: 200_000, canceledAmount: 150_000 }));
    const { run } = await check({ records });
    expect(res(run, 'P7')).toMatchObject({
      result: 'FAIL',
      violations: 1,
      details: [{ subject: o, detail: 'kind=ledger_gt_rows ledger=150000 active=100000 refunded=100000 order_status=REFUNDED' }],
    });
    expect(res(run, 'P8')).toMatchObject({ result: 'PASS', violations: 0, details: [] });
  });

  it('P7 취소 행이 없는데 결제 원장 누적 취소액이 있으면 위반이다', async () => {
    const o = await order({ status: 'CONFIRMED', amount: 100_000 });
    await payment({ orderId: o, amount: 100_000, approvedAt: NEAR_AS_OF, cancelledAmount: 100_000 });
    const records = emptyRecords();
    records.pg_charge.push(pgCharge({ orderRef: o, amount: 100_000, canceledAmount: 100_000 }));
    const { run } = await check({ records });
    expect(res(run, 'P7')).toMatchObject({
      result: 'FAIL',
      violations: 1,
      details: [{ subject: o, detail: 'kind=ledger_gt_rows ledger=100000 active=0 refunded=0 order_status=CONFIRMED' }],
    });
    expect(res(run, 'P8')).toMatchObject({ result: 'PASS', violations: 0, details: [] });
  });

  it('P7 VOIDED 취소 행은 합에서 빼고, VOIDED 행만 있는데 원장에 취소액이 있으면 위반이다', async () => {
    // ① VOIDED 100000원만, 원장 0 → 합 0 = 원장 0, 통과
    const voidOnly = await order({ status: 'CONFIRMED', amount: 100_000 });
    await cancellation({ orderId: voidOnly, status: 'VOIDED', refundAmount: 100_000 });
    await payment({ orderId: voidOnly, amount: 100_000, approvedAt: NEAR_AS_OF });
    // ② REFUNDED 50000원 + VOIDED 50000원, 원장 50000원 → active=refunded=50000, 통과
    const mixed = await order({ status: 'REFUNDED', amount: 100_000 });
    await cancellation({ orderId: mixed, status: 'REFUNDED', refundAmount: 50_000 });
    await cancellation({ orderId: mixed, status: 'VOIDED', refundAmount: 50_000 });
    await payment({ orderId: mixed, amount: 100_000, approvedAt: NEAR_AS_OF, cancelledAmount: 50_000 });
    // ③ VOIDED 100000원만, 원장 100000원 → active=refunded=0 < 원장, 위반
    const voidWithLedger = await order({ status: 'CONFIRMED', amount: 100_000 });
    await cancellation({ orderId: voidWithLedger, status: 'VOIDED', refundAmount: 100_000 });
    await payment({ orderId: voidWithLedger, amount: 100_000, approvedAt: NEAR_AS_OF, cancelledAmount: 100_000 });
    const records = emptyRecords();
    records.pg_charge.push(
      pgCharge({ orderRef: voidOnly, amount: 100_000, canceledAmount: 0 }),
      pgCharge({ orderRef: mixed, amount: 100_000, canceledAmount: 50_000 }),
      pgCharge({ orderRef: voidWithLedger, amount: 100_000, canceledAmount: 100_000 }),
    );
    const { run } = await check({ records });
    expect(res(run, 'P7')).toMatchObject({
      result: 'FAIL',
      violations: 1,
      details: [{ subject: voidWithLedger, detail: 'kind=ledger_gt_rows ledger=100000 active=0 refunded=0 order_status=CONFIRMED' }],
    });
    expect(res(run, 'P8')).toMatchObject({ result: 'PASS', violations: 0, details: [] });
  });

  it('P7 덜 준 환불: REFUNDED 취소 행 합이 결제 원장 누적 취소액보다 크면 위반이다', async () => {
    const o = await order({ status: 'REFUNDED', amount: 100_000 });
    await cancellation({ orderId: o, status: 'REFUNDED', refundAmount: 100_000 });
    await payment({ orderId: o, amount: 100_000, approvedAt: NEAR_AS_OF, cancelledAmount: 70_000 });
    const records = emptyRecords();
    records.pg_charge.push(pgCharge({ orderRef: o, amount: 100_000, canceledAmount: 70_000 }));
    const { run } = await check({ records });
    expect(res(run, 'P7')).toMatchObject({
      result: 'FAIL',
      violations: 1,
      details: [{ subject: o, detail: 'kind=refunded_gt_ledger ledger=70000 active=100000 refunded=100000 order_status=REFUNDED' }],
    });
    expect(res(run, 'P8')).toMatchObject({ result: 'PASS', violations: 0, details: [] });
  });

  it('P7 진행 중 취소 행과 먼저 반영된 결제 원장은 위반이 아니다', async () => {
    // ① REQUESTED 100000원, 원장 0
    const requested = await order({ status: 'CONFIRMED', amount: 100_000 });
    await cancellation({ orderId: requested, status: 'REQUESTED', refundAmount: 100_000 });
    await payment({ orderId: requested, amount: 100_000, approvedAt: NEAR_AS_OF });
    // ② REQUESTED 100000원, 원장 100000원(원장이 먼저 반영되고 행 상태가 아직 진행 중)
    const early = await order({ status: 'CONFIRMED', amount: 100_000 });
    await cancellation({ orderId: early, status: 'REQUESTED', refundAmount: 100_000 });
    await payment({ orderId: early, amount: 100_000, approvedAt: NEAR_AS_OF, cancelledAmount: 100_000 });
    // ③ REFUND_PENDING 50000원 + REFUNDED 50000원, 원장 100000원
    const mixed = await order({ status: 'PARTIALLY_REFUNDED', amount: 100_000 });
    await cancellation({ orderId: mixed, status: 'REFUND_PENDING', refundAmount: 50_000 });
    await cancellation({ orderId: mixed, status: 'REFUNDED', refundAmount: 50_000 });
    await payment({ orderId: mixed, amount: 100_000, approvedAt: NEAR_AS_OF, cancelledAmount: 100_000 });
    const records = emptyRecords();
    records.pg_charge.push(
      pgCharge({ orderRef: early, amount: 100_000, canceledAmount: 100_000 }),
      pgCharge({ orderRef: mixed, amount: 100_000, canceledAmount: 100_000 }),
    );
    const { run } = await check({ records });
    expect(res(run, 'P7')).toMatchObject({ result: 'PASS', violations: 0, details: [] });
    expect(res(run, 'P8')).toMatchObject({ result: 'PASS', violations: 0, details: [] });
  });

  it('P7 여러 표의 취소 행은 주문 합으로 견주고, 한 행의 REFUNDED 합이 원장을 넘으면 위반이다', async () => {
    // ① REFUNDED 30000원 + REFUND_PENDING 20000원, 원장 50000원 → active 50000 = 원장, refunded 30000 ≤ 원장, 통과
    const ok = await order({ status: 'PARTIALLY_REFUNDED', amount: 100_000 });
    await cancellation({ orderId: ok, status: 'REFUNDED', refundAmount: 30_000 });
    await cancellation({ orderId: ok, status: 'REFUND_PENDING', refundAmount: 20_000 });
    await payment({ orderId: ok, amount: 100_000, approvedAt: NEAR_AS_OF, cancelledAmount: 50_000 });
    // ② 같은 주문·행에 원장 20000원 → refunded 30000 > 원장 20000, 위반
    const partial = await order({ status: 'PARTIALLY_REFUNDED', amount: 100_000 });
    await cancellation({ orderId: partial, status: 'REFUNDED', refundAmount: 30_000 });
    await cancellation({ orderId: partial, status: 'REFUND_PENDING', refundAmount: 20_000 });
    await payment({ orderId: partial, amount: 100_000, approvedAt: NEAR_AS_OF, cancelledAmount: 20_000 });
    // ③ 두 행 모두 REFUNDED 30000·20000, 원장 40000 → refunded 50000 > 원장 40000, 위반
    const both = await order({ status: 'REFUNDED', amount: 100_000 });
    await cancellation({ orderId: both, status: 'REFUNDED', refundAmount: 30_000 });
    await cancellation({ orderId: both, status: 'REFUNDED', refundAmount: 20_000 });
    await payment({ orderId: both, amount: 100_000, approvedAt: NEAR_AS_OF, cancelledAmount: 40_000 });
    const records = emptyRecords();
    records.pg_charge.push(
      pgCharge({ orderRef: ok, amount: 100_000, canceledAmount: 50_000 }),
      pgCharge({ orderRef: partial, amount: 100_000, canceledAmount: 20_000 }),
      pgCharge({ orderRef: both, amount: 100_000, canceledAmount: 40_000 }),
    );
    const { run } = await check({ records });
    expect(res(run, 'P7')).toMatchObject({ result: 'FAIL', violations: 2 });
    expect(res(run, 'P7').details).toHaveLength(2);
    const details = new Map(res(run, 'P7').details.map((d) => [d.subject, d.detail]));
    expect(details.get(partial)).toBe('kind=refunded_gt_ledger ledger=20000 active=50000 refunded=30000 order_status=PARTIALLY_REFUNDED');
    expect(details.get(both)).toBe('kind=refunded_gt_ledger ledger=40000 active=50000 refunded=50000 order_status=REFUNDED');
    expect(res(run, 'P8')).toMatchObject({ result: 'PASS', violations: 0, details: [] });
  });

  it('P7 MERCH·COMPENSATED 결제는 대상이 아니고, VOIDED가 아닌 취소 행이 있는 다른 주문 상태는 본다', async () => {
    const records = emptyRecords();
    // ① MERCH 결제, 취소 행 0, 원장 100000원 → 대상 아님
    const merch = randomUUID();
    await payment({ orderId: merch, orderKind: 'MERCH', eventId: null, pg: 'SIMULATOR', amount: 100_000, approvedAt: NEAR_AS_OF, cancelledAmount: 100_000 });
    records.pg_charge.push(pgCharge({ orderRef: merch, amount: 100_000, canceledAmount: 100_000 }));
    // ② COMPENSATED 주문, 취소 행 0, 원장 100000원 → 대상 아님
    const comp = await order({ status: 'COMPENSATED', amount: 100_000 });
    await payment({ orderId: comp, amount: 100_000, approvedAt: NEAR_AS_OF, cancelledAmount: 100_000 });
    records.pg_charge.push(pgCharge({ orderRef: comp, amount: 100_000, canceledAmount: 100_000 }));
    // ③ COMPENSATED 주문에 REFUNDED 100000원·원장 70000원을 심어도 대상 아님(명시 제외)
    const compRows = await order({ status: 'COMPENSATED', amount: 100_000 });
    await cancellation({ orderId: compRows, status: 'REFUNDED', refundAmount: 100_000 });
    await payment({ orderId: compRows, amount: 100_000, approvedAt: NEAR_AS_OF, cancelledAmount: 70_000 });
    records.pg_charge.push(pgCharge({ orderRef: compRows, amount: 100_000, canceledAmount: 70_000 }));
    // ④ APPROVED 주문에 REFUNDED 100000원·원장 70000원 → VOIDED가 아닌 취소 행이 있으면 대상, 위반
    const approved = await order({ status: 'APPROVED', amount: 100_000 });
    await cancellation({ orderId: approved, status: 'REFUNDED', refundAmount: 100_000 });
    await payment({ orderId: approved, amount: 100_000, approvedAt: NEAR_AS_OF, cancelledAmount: 70_000 });
    records.pg_charge.push(pgCharge({ orderRef: approved, amount: 100_000, canceledAmount: 70_000 }));
    const { run } = await check({ records });
    expect(res(run, 'P7')).toMatchObject({
      result: 'FAIL',
      violations: 1,
      details: [{ subject: approved, detail: 'kind=refunded_gt_ledger ledger=70000 active=100000 refunded=100000 order_status=APPROVED' }],
    });
    expect(res(run, 'P8')).toMatchObject({ result: 'PASS', violations: 0, details: [] });
  });

  it('P8 결제사 취소 합과 결제 원장 누적 취소액이 같으면 통과한다(SIMULATOR·TOSS·PORTONE pay- 접두어)', async () => {
    const sim = await order({ status: 'REFUNDED', amount: 50_000 });
    await cancellation({ orderId: sim, status: 'REFUNDED', refundAmount: 50_000 });
    await payment({ orderId: sim, pg: 'SIMULATOR', amount: 50_000, approvedAt: NEAR_AS_OF, cancelledAmount: 50_000 });
    const portone = await order({ status: 'REFUNDED', amount: 30_000 });
    await cancellation({ orderId: portone, status: 'REFUNDED', refundAmount: 30_000 });
    await payment({ orderId: portone, pg: 'PORTONE', amount: 30_000, approvedAt: NEAR_AS_OF, cancelledAmount: 30_000 });
    const merch = randomUUID();
    await payment({ orderId: merch, orderKind: 'MERCH', eventId: null, pg: 'TOSS', amount: 20_000, approvedAt: NEAR_AS_OF, cancelledAmount: 20_000 });
    const records = emptyRecords();
    records.pg_charge.push(
      pgCharge({ orderRef: sim, pg: 'SIMULATOR', amount: 50_000, canceledAmount: 50_000 }),
      pgCharge({ orderRef: `pay-${portone}`, pg: 'PORTONE', amount: 30_000, canceledAmount: 30_000 }),
      pgCharge({ orderRef: merch, pg: 'TOSS', amount: 20_000, canceledAmount: 20_000 }),
    );
    const { run } = await check({ records });
    expect(res(run, 'P8')).toMatchObject({ result: 'PASS', violations: 0, details: [] });
    expect(res(run, 'P7')).toMatchObject({ result: 'PASS', violations: 0, details: [] });
  });

  it('P8 결제사 취소 합이 결제 원장보다 크면 위반이다', async () => {
    const o = await order({ status: 'REFUNDED', amount: 100_000 });
    await cancellation({ orderId: o, status: 'REFUNDED', refundAmount: 30_000 });
    await payment({ orderId: o, pg: 'SIMULATOR', amount: 100_000, approvedAt: NEAR_AS_OF, cancelledAmount: 30_000 });
    const records = emptyRecords();
    records.pg_charge.push(pgCharge({ orderRef: o, pg: 'SIMULATOR', amount: 100_000, canceledAmount: 50_000 }));
    const { run } = await check({ records });
    expect(res(run, 'P8')).toMatchObject({
      result: 'FAIL',
      violations: 1,
      details: [{ subject: o, detail: 'kind=pg_gt_ledger ledger=30000 pg_canceled=50000 pg_records=1 pg=SIMULATOR order_kind=TICKET' }],
    });
    expect(res(run, 'P7')).toMatchObject({ result: 'PASS', violations: 0, details: [] });
  });

  it('P8 결제 원장 누적 취소액이 결제사 취소 합보다 크면 위반이다', async () => {
    const o = await order({ status: 'REFUNDED', amount: 100_000 });
    await cancellation({ orderId: o, status: 'REFUNDED', refundAmount: 50_000 });
    await payment({ orderId: o, pg: 'SIMULATOR', amount: 100_000, approvedAt: NEAR_AS_OF, cancelledAmount: 50_000 });
    const records = emptyRecords();
    records.pg_charge.push(pgCharge({ orderRef: o, pg: 'SIMULATOR', amount: 100_000, canceledAmount: 30_000 }));
    const { run } = await check({ records });
    expect(res(run, 'P8')).toMatchObject({
      result: 'FAIL',
      violations: 1,
      details: [{ subject: o, detail: 'kind=ledger_gt_pg ledger=50000 pg_canceled=30000 pg_records=1 pg=SIMULATOR order_kind=TICKET' }],
    });
    expect(res(run, 'P7')).toMatchObject({ result: 'PASS', violations: 0, details: [] });
  });

  it('P8 결제 원장에 취소액이 있는데 승인된 결제사 기록이 없으면 위반이다', async () => {
    const merch = randomUUID();
    await payment({ orderId: merch, orderKind: 'MERCH', eventId: null, pg: 'SIMULATOR', amount: 100_000, approvedAt: NEAR_AS_OF, cancelledAmount: 50_000 });
    const { run } = await check({ records: emptyRecords() });
    expect(res(run, 'P8')).toMatchObject({
      result: 'FAIL',
      violations: 1,
      details: [{ subject: merch, detail: 'kind=ledger_gt_pg ledger=50000 pg_canceled=0 pg_records=0 pg=SIMULATOR order_kind=MERCH' }],
    });
    expect(res(run, 'P7')).toMatchObject({ result: 'PASS', violations: 0, details: [] });
  });

  it('P8 입금 전 취소(DEPOSIT_CANCELED)는 결제사 취소가 있어도 대상이 아니고, 승인되지 않은 결제사 기록은 합에서 뺀다', async () => {
    // ① 입금 전 취소: 결제사에는 전액 취소가 보이지만 원장은 cancelled_amount=0·FAILED, 대상 아님
    const deposit = await order({ status: 'FAILED', amount: 10_000 });
    await payment({ orderId: deposit, status: 'FAILED', failureCategory: 'DEPOSIT_CANCELED', amount: 10_000, approvedAt: NEAR_AS_OF, cancelledAmount: 0 });
    // ② 승인되지 않은 결제사 기록(approved_at null)은 합에서 빠진다 → 원장 0, 승인 기록 없음
    const unapproved = await order({ status: 'CONFIRMED', amount: 100_000 });
    await payment({ orderId: unapproved, status: 'APPROVED', amount: 100_000, approvedAt: NEAR_AS_OF, cancelledAmount: 0 });
    const records = emptyRecords();
    records.pg_charge.push(
      pgCharge({ orderRef: deposit, pg: 'SIMULATOR', amount: 10_000, canceledAmount: 10_000 }),
      pgCharge({ orderRef: unapproved, pg: 'SIMULATOR', amount: 10_000, canceledAmount: 10_000, approvedAt: null }),
    );
    const { run } = await check({ records });
    expect(res(run, 'P8')).toMatchObject({ result: 'PASS', violations: 0, details: [] });
    expect(res(run, 'P7')).toMatchObject({ result: 'PASS', violations: 0, details: [] });
  });

  it('P8 결제사별로 맞추고 같은 주문의 승인 기록 취소액을 합한다', async () => {
    // ① TOSS TICKET 결제 원장 50000원, 같은 주문의 TOSS 승인 기록 둘(20000·30000) → 합 50000, 통과(P2는 승인 기록 둘로 함께 FAIL하지만 이 시험은 P8만 본다)
    const summed = await order({ status: 'REFUNDED', amount: 50_000 });
    await cancellation({ orderId: summed, status: 'REFUNDED', refundAmount: 50_000 });
    await payment({ orderId: summed, pg: 'TOSS', amount: 50_000, approvedAt: NEAR_AS_OF, cancelledAmount: 50_000 });
    const records = emptyRecords();
    records.pg_charge.push(
      pgCharge({ orderRef: summed, pg: 'TOSS', amount: 50_000, canceledAmount: 20_000 }),
      pgCharge({ orderRef: summed, pg: 'TOSS', amount: 50_000, canceledAmount: 30_000 }),
    );
    let run = (await check({ records })).run;
    expect(res(run, 'P8')).toMatchObject({ result: 'PASS', violations: 0, details: [] });
    expect(res(run, 'P7')).toMatchObject({ result: 'PASS', violations: 0, details: [] });
    // ② 같은 TOSS 결제에 PORTONE 기록(pay- 접두어, 전액 취소라 P6도 뺀다)만 있고 TOSS 기록이 없으면 결제사별로 맞추지 못해 위반
    records.pg_charge = [pgCharge({ orderRef: `pay-${summed}`, pg: 'PORTONE', amount: 50_000, canceledAmount: 50_000 })];
    run = (await check({ records })).run;
    expect(res(run, 'P8')).toMatchObject({
      result: 'FAIL',
      violations: 1,
      details: [{ subject: summed, detail: 'kind=ledger_gt_pg ledger=50000 pg_canceled=0 pg_records=0 pg=TOSS order_kind=TICKET' }],
    });
    expect(res(run, 'P7')).toMatchObject({ result: 'PASS', violations: 0, details: [] });
    // ③ PORTONE TICKET 결제 원장 40000원 + pay- 접두어 기록 40000원 → 통과(①의 TOSS 기록도 함께 둬 앞 결제도 통과)
    const portone = await order({ status: 'REFUNDED', amount: 40_000 });
    await cancellation({ orderId: portone, status: 'REFUNDED', refundAmount: 40_000 });
    await payment({ orderId: portone, pg: 'PORTONE', amount: 40_000, approvedAt: NEAR_AS_OF, cancelledAmount: 40_000 });
    records.pg_charge = [
      pgCharge({ orderRef: summed, pg: 'TOSS', amount: 50_000, canceledAmount: 20_000 }),
      pgCharge({ orderRef: summed, pg: 'TOSS', amount: 50_000, canceledAmount: 30_000 }),
      pgCharge({ orderRef: `pay-${portone}`, pg: 'PORTONE', amount: 40_000, canceledAmount: 40_000 }),
    ];
    run = (await check({ records })).run;
    expect(res(run, 'P8')).toMatchObject({ result: 'PASS', violations: 0, details: [] });
    expect(res(run, 'P7')).toMatchObject({ result: 'PASS', violations: 0, details: [] });
  });
});

describe('유보석과 초대권(ADR-0710·0712, docs/features/reserved-seats.md §10)', () => {
  const invite = async (o: { status?: string; seatStatus?: string | null; ticketStatus: string }) => {
    const [id, reservationId, ticketId, seatId] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    await ins('purchase', 'invitation', { id, reservation_id: reservationId, recipient_name: '홍길동', status: o.status ?? 'ISSUED', ticket_id: ticketId });
    if (o.seatStatus !== null) await ins('purchase', 'seat_sale', { event_id: EVENT, seat_id: seatId, order_id: reservationId, status: o.seatStatus ?? 'RESERVED' });
    await ins('ticket', 'ticket', { id: ticketId, event_id: EVENT, seat_id: seatId, status: o.ticketStatus });
    return { id, seatId, ticketId };
  };

  it('RS-T19 ② 유보 줄이 있는 초대권과 거둬서 무효가 된 초대권은 어느 불변식도 어기지 않는다', async () => {
    await invite({ ticketStatus: 'ISSUED' });
    await invite({ status: 'RECLAIMED', ticketStatus: 'VOIDED' });
    await ins('purchase', 'event_sale', { event_id: EVENT, sellable_seats: 10 });
    expect(failed((await check()).run)).toEqual([]);
  });

  it('RS-T19 ③ 유보석과 판매가 한 좌석에 함께 있으면 S1, 유보 줄이 없는 초대권은 P10, 끝난 초대권의 살아 있는 표는 P5 위반이다', async () => {
    const { seatId } = await invite({ ticketStatus: 'ISSUED' });
    await ins('purchase', 'seat_sale', { event_id: EVENT, seat_id: seatId, order_id: randomUUID(), status: 'PENDING' });
    const loose = await invite({ seatStatus: null, ticketStatus: 'ISSUED' });
    const ended = await invite({ status: 'RECLAIMED', ticketStatus: 'ISSUED' });
    const { run } = await check();
    expect(res(run, 'S1').details.map((d) => d.subject)).toEqual([`${EVENT}:${seatId}`]);
    expect(res(run, 'P10').details.map((d) => d.subject)).toEqual([loose.id]);
    expect(res(run, 'P5').details.map((d) => d.subject)).toEqual([ended.ticketId]);
  });
});

describe('매표소 판매(ADR-0648, docs/features/box-office.md §12)', () => {
  const walkup = async (o: { status: string; ticketId?: string; seatStatus?: string | null; refundAmount?: number; refundStatus?: string }) => {
    const id = randomUUID();
    const seatId = randomUUID();
    await ins('purchase', 'walkup_sale', { id, event_id: EVENT, seller_account_id: randomUUID(), status: o.status, amount: 10_000, refund_amount: o.refundAmount ?? null, refund_status: o.refundStatus ?? null });
    await ins('purchase', 'walkup_sale_item', { sale_id: id, seat_id: seatId, ticket_id: o.ticketId ?? null });
    if (o.seatStatus !== null) await ins('purchase', 'seat_sale', { event_id: EVENT, seat_id: seatId, order_id: id, status: o.seatStatus ?? 'SOLD' });
    return { id, seatId };
  };
  const p9 = async () => res((await check()).run, 'P9').details.map((d) => [d.subject, d.detail.split(' ')[0]]);

  it('BX-T13 ① 제대로 팔린 매표소 판매와 그 종이 표는 어느 불변식도 어기지 않는다', async () => {
    const ticketId = randomUUID();
    const sale = await walkup({ status: 'SOLD', ticketId });
    await payment({ orderId: sale.id });
    await ins('ticket', 'ticket', { id: ticketId, event_id: EVENT, seat_id: sale.seatId, status: 'ACTIVE' });
    await ins('purchase', 'event_sale', { event_id: EVENT, sellable_seats: 10 });
    expect(failed((await check()).run)).toEqual([]);
  });

  it('BX-T13 ② 결제가 취소됐는데 살아 있는 종이 표는 P5 위반이다', async () => {
    const ticketId = randomUUID();
    const sale = await walkup({ status: 'CANCELED', ticketId, seatStatus: 'RETURNED', refundAmount: 10_000, refundStatus: 'DONE' });
    await payment({ orderId: sale.id, status: 'CANCELED', cancelledAmount: 10_000 });
    await ins('ticket', 'ticket', { id: ticketId, event_id: EVENT, seat_id: sale.seatId, status: 'ACTIVE' });
    // 결제사도 전액 취소로 적었다. 남은 어긋남은 살아 있는 표뿐이다
    const records = { ...emptyRecords(), pg_charge: [pgCharge({ orderRef: sale.id, amount: 10_000, canceledAmount: 10_000 })] };
    expect(failed((await check({ records })).run)).toEqual(['P5']);
  });

  it('BX-T13 ③ 돈을 받은 지 60초가 넘었는데 판매가 끝나지 않았거나 놓였으면 위반이고, 60초까지는 아니다', async () => {
    const collecting = await walkup({ status: 'COLLECTING', seatStatus: 'PENDING' });
    const released = await walkup({ status: 'RELEASED', seatStatus: 'RETURNED' });
    const fresh = await walkup({ status: 'COLLECTING', seatStatus: 'PENDING' });
    for (const sale of [collecting, released]) await payment({ orderId: sale.id });
    await payment({ orderId: fresh.id, approvedAt: NEAR_AS_OF });
    expect(await p9()).toEqual([collecting.id, released.id].sort().map((id) => [id, 'charged_not_sold']));
  });

  it('BX-T13 ④ 받은 돈이 없거나 금액이 다른데 팔린 판매, 좌석 판매 행이 풀린 판매는 위반이다', async () => {
    const unpaid = await walkup({ status: 'SOLD' });
    const wrong = await walkup({ status: 'SOLD' });
    await payment({ orderId: wrong.id, amount: 9_000 });
    const loose = await walkup({ status: 'SOLD', seatStatus: 'RETURNED' });
    await payment({ orderId: loose.id });
    const want = [[unpaid.id, 'sold_without_charge'], [wrong.id, 'sold_without_charge'], [loose.id, 'seat_missing']];
    expect(await p9()).toEqual(want.sort((a, b) => String(a[0]).localeCompare(String(b[0]))));
  });

  it('BX-T13 ⑤ 취소에 적은 환불액보다 더 돌려줬거나 끝났다면서 덜 돌려준 판매는 위반이고, 돌려주는 중인 판매는 아니다', async () => {
    const sale = async (cancelledAmount: number, refundStatus: string) => {
      const s = await walkup({ status: 'CANCELED', seatStatus: 'RETURNED', refundAmount: 1_000, refundStatus });
      await payment({ orderId: s.id, status: cancelledAmount > 0 ? 'PARTIAL_CANCELED' : 'APPROVED', cancelledAmount });
      return s.id;
    };
    const over = await sale(2_000, 'DONE');
    const under = await sale(0, 'DONE');
    await sale(1_000, 'DONE');
    await sale(0, 'PENDING');
    expect(await p9()).toEqual([over, under].sort().map((id) => [id, 'refund_mismatch']));
  });
});

describe('정산 돈 불변식(J-T25, settlement §13)', () => {
  const PROMOTER = randomUUID();
  /** J-T1 정산서: 판매 3,000만 원(승인 3건), 환급 200만 원, 수수료 280만 원, 부가세 28만 원, 지급액 2,492만 원 */
  async function jt25() {
    const st = randomUUID();
    const pays: string[] = [];
    for (const amount of [10_000_000, 12_000_000, 8_000_000]) {
      const p = await payment({ orderId: await order({ amount }), amount, approvedAt: '2026-11-02T08:30:00+09:00' });
      pays.push(p);
      await ins('payment', 'statement_source', { statement_id: st, source_id: p, kind: 'GROSS', payment_id: p, amount });
    }
    const cancel = randomUUID();
    await ins('payment', 'payment_cancel', { id: cancel, payment_id: pays[2], amount: 2_000_000, status: 'CANCELED', canceled_at: '2026-11-02T09:00:00+09:00' });
    await ins('payment', 'statement_source', { statement_id: st, source_id: cancel, kind: 'REFUND', payment_id: pays[2], amount: 2_000_000 });
    // 승인 시각은 KST 11월 2일 08:30(UTC로는 11월 1일 23:30). 대사 날짜는 KST라 11월 2일 대사가 DONE이어야 한다
    await ins('payment', 'reconciliation_run', { id: randomUUID(), pg: 'SIMULATOR', recon_date: '2026-11-02', status: 'DONE' });
    await ins('payment', 'reconciliation_run', { id: randomUUID(), pg: 'SIMULATOR', recon_date: '2026-11-01', status: 'FAILED' });
    await ins('payment', 'settlement_statement', {
      id: st, promoter_id: PROMOTER, kind: 'EVENT', event_id: EVENT, pg: 'SIMULATOR', gross_amount: 30_000_000, refund_amount: 2_000_000,
      commission_amount: 2_800_000, commission_vat: 280_000, offset_amount: 0, payout_amount: 24_920_000, revision: 1, status: 'PAID',
    });
    await ins('payment', 'payout', { id: randomUUID(), statement_id: st, seq: 1, amount: 10_000_000, ref_payout_id: `${st}-1`, status: 'COMPLETED' });
    await ins('payment', 'payout', { id: randomUUID(), statement_id: st, seq: 2, amount: 14_920_000, ref_payout_id: `${st}-2`, status: 'COMPLETED' });
    await ins('payment', 'payout', { id: randomUUID(), statement_id: st, seq: 3, amount: 5_000_000, ref_payout_id: `${st}-3`, status: 'FAILED' });
    // J-T24: 미수금 100만 원을 30만·70만 원으로 상계하고 70만 원을 되돌렸다 → 남은 금액 70만 원
    const rcv = randomUUID();
    await ins('payment', 'partner_receivable', { id: rcv, promoter_id: PROMOTER, cause: 'REFUND_AFTER_PAYOUT', pg: 'SIMULATOR', amount: 1_000_000, remaining: 700_000, status: 'OPEN' });
    const m2 = randomUUID();
    await ins('payment', 'receivable_movement', { id: randomUUID(), receivable_id: rcv, statement_id: randomUUID(), kind: 'OFFSET', amount: 300_000 });
    await ins('payment', 'receivable_movement', { id: m2, receivable_id: rcv, statement_id: randomUUID(), kind: 'OFFSET', amount: 700_000 });
    await ins('payment', 'receivable_movement', { id: randomUUID(), receivable_id: rcv, kind: 'REVERSAL', amount: 700_000, reverses_id: m2 });
    return { st, pays, cancel, rcv };
  }
  const settle = async () => (await check()).run.results.filter((r) => r.id.startsWith('M'));

  it('J-T25 시험 데이터에서 다섯 불변식이 모두 0건이다', async () => {
    await jt25();
    expect((await settle()).map((r) => [r.id, r.violations])).toEqual([['M1', 0], ['M2', 0], ['M3', 0], ['M4', 0], ['M5', 0]]);
  });

  it('원본 연결의 날짜 표기 설정(DateStyle)이 ISO가 아니어도 날짜·시각을 똑같이 읽는다(새 맥락 리뷰 2)', async () => {
    await jt25();
    await db.payment!.query("SET DateStyle = 'SQL, DMY'");
    await db.purchase!.query("SET DateStyle = 'German'");
    try {
      expect((await settle()).map((r) => [r.id, r.violations])).toEqual([['M1', 0], ['M2', 0], ['M3', 0], ['M4', 0], ['M5', 0]]);
    } finally {
      await db.payment!.query('RESET DateStyle');
      await db.purchase!.query('RESET DateStyle');
    }
  });

  it('M1 PAID 정산서의 완료 지급 합이 지급액과 다르다', async () => {
    const { st } = await jt25();
    await db.payment!.query("UPDATE payout SET status = 'FAILED' WHERE statement_id = $1 AND seq = 2", [st]);
    expect(res((await check()).run, 'M1')).toMatchObject({ violations: 1, details: [{ subject: st, detail: 'payout_amount=24920000 completed=10000000' }] });
  });

  it('M2 지급 건(실패·취소 제외) 합이 지급액보다 크다', async () => {
    const { st } = await jt25();
    await db.payment!.query("UPDATE payout SET status = 'REQUESTED' WHERE statement_id = $1 AND seq = 3", [st]);
    expect(res((await check()).run, 'M2').violations).toBe(1);
  });

  it('M3 되돌림을 빼지 않은 남은 금액, 음수 남은 금액', async () => {
    const { rcv } = await jt25();
    await db.payment!.query('UPDATE partner_receivable SET remaining = 0 WHERE id = $1', [rcv]);
    expect(res((await check()).run, 'M3')).toMatchObject({ violations: 1, details: [{ subject: rcv, detail: 'amount=1000000 remaining=0 moved=300000' }] });
    const neg = randomUUID();
    await ins('payment', 'partner_receivable', { id: neg, promoter_id: PROMOTER, cause: 'CHARGEBACK', amount: 100, remaining: -50, status: 'OPEN' });
    await ins('payment', 'receivable_movement', { id: randomUUID(), receivable_id: neg, kind: 'OFFSET', amount: 150 });
    expect(res((await check()).run, 'M3').violations).toBe(2);
  });

  it('M4 한 환급이 SUPERSEDED가 아닌 정산서 둘에 들어갔다', async () => {
    const { pays, cancel } = await jt25();
    const v2 = randomUUID();
    await ins('payment', 'settlement_statement', {
      id: v2, promoter_id: PROMOTER, kind: 'EVENT', event_id: EVENT, pg: 'SIMULATOR', gross_amount: 0, refund_amount: 2_000_000,
      commission_amount: 0, commission_vat: 0, offset_amount: 0, payout_amount: 0, revision: 2, status: 'SUPERSEDED',
    });
    await ins('payment', 'statement_source', { statement_id: v2, source_id: cancel, kind: 'REFUND', payment_id: pays[2], amount: 2_000_000 });
    expect(res((await check()).run, 'M4').violations).toBe(0);
    await db.payment!.query("UPDATE settlement_statement SET status = 'CALCULATED' WHERE id = $1", [v2]);
    expect(res((await check()).run, 'M4')).toMatchObject({ violations: 1, details: [{ subject: cancel }] });
  });

  it('M5 판매 대금 ≠ 쓴 승인 합, 대사가 끝나지 않은 날, 뺀 결제 목록에 든 결제, 다른 회차의 결제', async () => {
    const { st, pays } = await jt25();
    await db.payment!.query("UPDATE reconciliation_run SET status = 'RUNNING' WHERE recon_date = '2026-11-02'");
    expect(res((await check()).run, 'M5').details.map((d) => d.detail)).toEqual(['not_reconciled', 'not_reconciled', 'not_reconciled']);
    await db.payment!.query("UPDATE reconciliation_run SET status = 'DONE' WHERE recon_date = '2026-11-02'");
    await db.payment!.query('UPDATE settlement_statement SET gross_amount = 29000000, excluded_payments = $2::jsonb WHERE id = $1', [st, JSON.stringify([pays[0]])]);
    const other = await payment({ orderId: await order(), event: randomUUID(), approvedAt: '2026-11-02T12:00:00+09:00', amount: 500 });
    await ins('payment', 'statement_source', { statement_id: st, source_id: other, kind: 'GROSS', payment_id: other, amount: 500 });
    const r = res((await check()).run, 'M5');
    expect(r.details).toEqual(
      expect.arrayContaining([
        { subject: st, detail: 'gross_amount=29000000 sources=30000500' },
        { subject: `${st}:${pays[0]}`, detail: 'excluded' },
        { subject: `${st}:${other}`, detail: 'other_event_or_pg' },
      ]),
    );
    expect(r.violations).toBe(3);
  });
});

describe('시각 기준', () => {
  it('as_of는 주입한 시계다', async () => {
    const { run } = await check({ asOf: '2026-11-02T01:00:00Z' });
    expect(run.asOf).toBe(Date.parse('2026-11-02T10:00:00+09:00'));
  });
});
