// 날짜별 판매표의 HTTP 경로(ADR-0720 결정 3, docs/security/asvs/control-tower.md). 역할 가드와 기간 검사는 진짜를 지나고, 회차의 주인과 판매 장부만 대역이다.
// 장부에서 세는 규칙은 test-int/daily-sales.int.test.ts가 실제 PostgreSQL로 본다.
import 'reflect-metadata';
import { Writable } from 'node:stream';
import { createService, fakeClock } from '@peaket/platform';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { BoxOfficeProblem } from '../src/modules/box-office/index.js';
import { DailySales, type DailySalesReader, type DailySalesRow } from '../src/modules/daily-sales/index.js';
import { MemoryPurchaseSessions } from '../src/modules/inventory/index.js';
import { EVENT, OwnersDouble, PROMOTER } from './box-office-world.js';
import { Admins } from './scanner-http.js';

const NOW = Date.parse('2027-01-03T03:00:00.000Z');
const OTHER_EVENT = '0194f065-0000-7000-8000-0000000fffff';
const row = (date: string, over: Partial<DailySalesRow> = {}): DailySalesRow => ({ date, soldCount: 0, soldAmount: 0, canceledCount: 0, canceledAmount: 0, invitationIssuedCount: 0, invitationEndedCount: 0, ...over });
const ROWS = [
  row('2027-01-01', { soldCount: 3, soldAmount: 450_000, invitationIssuedCount: 2 }),
  row('2027-01-02', { soldCount: 1, soldAmount: 100_000, canceledCount: 2, canceledAmount: 300_000 }),
  row('2027-01-03', { canceledCount: 1, canceledAmount: 100_000, invitationEndedCount: 1 }),
];

class ReaderDouble implements DailySalesReader {
  rows: readonly DailySalesRow[] = ROWS;
  reads = 0;
  async read(): Promise<readonly DailySalesRow[]> {
    this.reads += 1;
    return this.rows;
  }
}

async function stage() {
  const clock = fakeClock({ now: NOW });
  const [owners, reader, admins, sessions] = [new OwnersDouble(), new ReaderDouble(), new Admins(), new MemoryPurchaseSessions()];
  const svc = await createService({
    name: 'purchase-svc',
    module: AppModule.register({ memory: true, sessions, dailySales: new DailySales({ owners, reader, clock }) }),
    purchaseSessions: sessions,
    env: { PEAKET_ENV: 'ci' },
    clock,
    logDestination: new Writable({ write: (_chunk, _e, cb) => cb() }),
    adminAuthz: admins,
  });
  const get = async (query = '', eventId = EVENT) => {
    const r = await svc.http.inject({ method: 'GET', url: `/v1/partner/events/${eventId}/daily-sales${query}`, headers: { 'x-user-id': '0194f065-0000-7000-8000-00000000a0a1', 'x-session-id': JSON.stringify(admins.answer), 'x-user-aud': 'partner' } });
    return { status: r.statusCode, body: JSON.parse(r.payload) as Record<string, unknown>, cache: r.headers['cache-control'] };
  };
  return { svc, clock, owners, reader, admins, get };
}

let s: Awaited<ReturnType<typeof stage>>;
beforeEach(async () => {
  s = await stage();
}, 30_000);
afterEach(() => s.svc.close());

const counts = (soldCount: number, soldAmount: number, canceledCount: number, canceledAmount: number, invitationIssuedCount = 0, invitationEndedCount = 0) => ({ soldCount, soldAmount, canceledCount, canceledAmount, invitationIssuedCount, invitationEndedCount });

describe('날짜별 판매표', () => {
  test('C-T81 ① 기간을 주지 않으면 모든 날과 합계를 준다. 실무자도 본다', async () => {
    s.admins.answer = { valid: true, role: 'partner_member', tenantId: PROMOTER };
    const total = counts(4, 550_000, 3, 400_000, 2, 1);
    expect(await s.get()).toEqual({ status: 200, cache: 'no-store', body: { eventId: EVENT, asOf: '2027-01-03T03:00:00.000Z', days: ROWS, total, allTime: total } });
  });

  test('C-T81 ② 기간을 고르면 첫날과 마지막 날을 넣어 그 날들만 합하고, 전체 합계는 그대로다', async () => {
    const { body } = await s.get('?from=2027-01-02&to=2027-01-02');
    expect(body).toMatchObject({ days: [ROWS[1]], total: counts(1, 100_000, 2, 300_000), allTime: counts(4, 550_000, 3, 400_000, 2, 1) });
    expect((await s.get('?from=2027-01-02')).body.days).toEqual(ROWS.slice(1));
    expect((await s.get('?to=2027-01-01')).body.days).toEqual(ROWS.slice(0, 1));
    expect((await s.get('?from=2026-01-01&to=2026-12-31')).body).toMatchObject({ days: [], total: counts(0, 0, 0, 0) });
  });

  test.each(['?from=2027-01-03&to=2027-01-02', '?from=2027-02-30', '?from=20270101', '?to=어제'])('C-T81 ③ [ASVS v5.0.0-2.2.1] 틀린 기간(%s)은 400이고 장부를 읽지 않는다', async (query) => {
    expect((await s.get(encodeURI(query))).status).toBe(400);
    expect(s.reader.reads).toBe(0);
  });

  test('C-T81 ④ [ASVS v5.0.0-8.2.2] 남의 회차와 없는 회차는 같은 404다. 남이 먼저 읽어 기억한 값도 주지 않는다', async () => {
    expect((await s.get()).status).toBe(200);
    s.admins.answer = { valid: true, role: 'partner_admin', tenantId: '0194f065-0000-7000-8000-00000000eeee' };
    const [others, missing] = [await s.get(), await s.get('', OTHER_EVENT)];
    expect([others.status, missing.status]).toEqual([404, 404]);
    expect(others.body.type).toEqual(missing.body.type);
    expect(JSON.stringify(others.body)).not.toContain('soldCount');
    expect(s.reader.reads).toBe(1);
  });

  test('C-T81 ⑤ [ASVS v5.0.0-8.2.1] 파트너가 아닌 역할은 403이다', async () => {
    s.admins.answer = { valid: true, role: 'cs_agent', tenantId: PROMOTER };
    expect((await s.get()).status).toBe(403);
    expect(s.reader.reads).toBe(0);
  });

  test('C-T81 ⑥ 회차의 주인을 확인하지 못하면 503이고 값을 주지 않는다', async () => {
    s.owners.promoterOf = async () => {
      throw new BoxOfficeProblem('dependency-unavailable');
    };
    expect((await s.get()).status).toBe(503);
    expect(s.reader.reads).toBe(0);
  });

  test('C-T81 ⑦ 1분 안에는 장부를 다시 읽지 않고, 1분이 지나면 새로 센다', async () => {
    await Promise.all([s.get(), s.get('?from=2027-01-02')]);
    s.clock.advance(59_999);
    await s.get();
    expect(s.reader.reads).toBe(1);
    s.clock.advance(1);
    s.reader.rows = ROWS.slice(0, 1);
    expect((await s.get()).body).toMatchObject({ asOf: '2027-01-03T03:01:00.000Z', allTime: counts(3, 450_000, 0, 0, 2) });
  });

  test('C-T81 ⑧ 장부를 읽지 못한 답은 기억하지 않는다', async () => {
    const read = s.reader.read.bind(s.reader);
    s.reader.read = async () => {
      throw new Error('연결 끊김');
    };
    expect((await s.get()).status).toBe(500);
    s.reader.read = read;
    expect((await s.get()).status).toBe(200);
  });
});
