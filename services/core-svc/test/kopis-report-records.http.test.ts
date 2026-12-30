// 관제 파트너사 화면의 공연정보 전송 기록(SCR-065, FR-054, ADR-0679). 실제 표를 읽는 것은 test-int/kopis-report.int.test.ts가 본다.
import 'reflect-metadata';
import { createService, fakeClock } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import type { KopisReportRecord, KopisReportRecords } from '../src/modules/kopis/index.js';
import { FakeIdentity, logSinkUnit, NOW_MS } from './support.js';

const PROMOTER = '0199a000-0000-7000-8000-000000000001';
const URL = `/v1/ops/promoters/${PROMOTER}/kopis-reports`;
const event = (n: number) => `0199a000-0000-7000-8000-0000000000${String(n).padStart(2, '0')}`;
const record = (over: Partial<KopisReportRecord>): KopisReportRecord => ({
  reportDate: '2026-12-01',
  eventId: event(1),
  title: '겨울 콘서트',
  startsAt: new Date('2027-01-10T10:00:00.000Z'),
  status: 'SENT',
  attempts: 1,
  sentAt: new Date('2026-12-02T14:59:59.999Z'),
  lastError: null,
  payloadHash: 'a'.repeat(64),
  ...over,
});
const rows = [
  record({ reportDate: '2026-12-03', eventId: event(2), status: 'RETRYING', sentAt: null, lastError: 'TIMEOUT' }),
  record({ reportDate: '2026-12-02', lastError: 'UNAVAILABLE', sentAt: new Date('2026-12-03T15:00:00.000Z') }),
  record({}),
];
/** 저장소의 약속(최근 날부터, 같은 날은 회차 ID 큰 것부터)을 지키는 대역 */
const records: KopisReportRecords = {
  ofPromoter: async ({ promoterId, after, limit }) =>
    promoterId === PROMOTER ? rows.filter((r) => !after || r.reportDate < after.reportDate || (r.reportDate === after.reportDate && r.eventId < after.eventId)).slice(0, limit) : [],
};

const identity = new FakeIdentity();
let svc: Awaited<ReturnType<typeof createService>>;
beforeAll(async () => {
  svc = await createService({ name: 'core-svc-kopis-records', module: AppModule.register({ memory: true, kopisReports: records }), env: { PEAKET_ENV: 'ci' }, clock: fakeClock({ now: NOW_MS }), logDestination: logSinkUnit().stream, adminAuthz: identity });
});
afterAll(async () => {
  await svc?.close();
});
const get = (url: string, headers = identity.ops('operator')) => svc.http.inject({ method: 'GET', url, headers });

describe('SCR-065 공연정보 전송 기록', () => {
  test('SCR-065_FR-054 다음 날 자정까지 보낸 것은 제때이고 그 뒤는 늦은 것이며, 보낸 줄에는 앞선 실패의 까닭을 주지 않는다', async () => {
    const r = await get(URL);
    expect(r.statusCode, r.payload).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.json().items.map((x: Record<string, unknown>) => [x.reportDate, x.status, x.isLate, x.failureCode])).toEqual([
      ['2026-12-03', 'RETRYING', false, 'TIMEOUT'],
      ['2026-12-02', 'SENT', true, null],
      ['2026-12-01', 'SENT', false, null],
    ]);
    expect(r.payload).not.toContain('lastError');
  });

  test('SCR-065_FR-054 커서로 이어 받으면 빠지거나 겹치지 않고, 모르는 커서는 400이다', async () => {
    const seen: string[] = [];
    let cursor: string | null = '';
    while (cursor !== null) {
      const page: { items: { reportDate: string }[]; nextCursor: string | null } = (await get(`${URL}?limit=1${cursor ? `&cursor=${cursor}` : ''}`)).json();
      seen.push(...page.items.map((x) => x.reportDate));
      cursor = page.nextCursor;
    }
    expect(seen).toEqual(['2026-12-03', '2026-12-02', '2026-12-01']);
    for (const raw of ['x', `2026-02-30~${event(1)}`, `2026-12-01~nope`]) {
      const r = await get(`${URL}?cursor=${Buffer.from(raw).toString('base64url')}`);
      expect(r.statusCode, raw).toBe(400);
    }
  });

  test('SCR-065_FR-054 판매 승인을 다루지 않는 열람자는 403이고 다른 파트너사는 빈 목록이다', async () => {
    expect((await get(URL, identity.ops('viewer'))).statusCode).toBe(403);
    expect((await get(URL.replace(PROMOTER, event(99)))).json()).toEqual({ items: [], nextCursor: null });
  });
});
