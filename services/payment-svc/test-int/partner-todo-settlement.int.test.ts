// F-07-12-todo 정산 이의 기한 개수 — 실제 PostgreSQL 18(DrizzleSettlementStore.disputeDueSummary).
// 계획 docs/review/plans/F-07-12-todo.md §2 AC-01·AC-02·AC-07, §3 I-06, §6. 메모리 짝은 test/partner-todo-settlement.test.ts이고 경우는 같은 계약 파일에서 온다.
// 정본: docs/features/settlement.md §4.4 '이의 기한'(기한 시각부터 닫힌다)·상태 표 NOTIFIED 행.
// 시험 담당이 구현 전에 썼다(ADR-0372). 구현 전에는 disputeDueSummary가 없어 실패한다.
import { createDatabase, fakeClock, type Database } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migratePayment } from '../scripts/migrate.mjs';
import { DrizzleSettlementStore } from '../src/modules/settlement/index.js';
import { type DisputeDueSummaryReader, EMPTY_PROMOTER, EXPECTED, NOW, OTHER_PROMOTER, PROMOTER, seedDisputeCases } from '../test/partner-todo-settlement-contract.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

let pgc: PostgresContainer;
let db: Database;
let store: DrizzleSettlementStore & Partial<DisputeDueSummaryReader>;

beforeAll(async () => {
  pgc = await startPostgres();
  await migratePayment(pgc.url);
  db = createDatabase({ url: pgc.url, profile: 'general', max: 4, applicationName: 'f0712todo-dispute-due' });
  store = new DrizzleSettlementStore(db, fakeClock({ now: NOW.getTime() }));
  await seedDisputeCases(store);
}, 180_000);

afterAll(async () => {
  await db?.close();
  pgc?.stop();
});

const reader = (): DisputeDueSummaryReader => {
  if (typeof store.disputeDueSummary !== 'function') throw new Error('DrizzleSettlementStore.disputeDueSummary가 없다');
  return { disputeDueSummary: (p, n) => store.disputeDueSummary!.call(store, p, n) };
};

describe('F-07-12-todo AC-01·AC-02 정산 이의 기한 개수(실제 PostgreSQL)', () => {
  test('F-07-12-todo AC-01 ① 이의 기간 안 NOTIFIED 2건과 가장 이른 기한(밀리초까지), 지난 기한·DISPUTED·CONFIRMED·다른 파트너 제외', async () => {
    await expect(reader().disputeDueSummary(PROMOTER, NOW)).resolves.toEqual(EXPECTED.promoter);
    await expect(reader().disputeDueSummary(OTHER_PROMOTER, NOW)).resolves.toEqual(EXPECTED.other);
  });

  test('F-07-12-todo AC-02 ① 기한 = now + 1ms는 세고 ② 기한 = now는 세지 않는다(DB의 timestamptz 비교도 같은 쪽)', async () => {
    await expect(reader().disputeDueSummary(PROMOTER, new Date(NOW.getTime() - 1))).resolves.toEqual({ dueCount: 3, earliestDueAt: NOW });
    await expect(reader().disputeDueSummary(PROMOTER, new Date(NOW.getTime() + 1))).resolves.toEqual({ dueCount: 1, earliestDueAt: new Date(NOW.getTime() + 2 * 86_400_000) });
  });

  test('F-07-12-todo AC-01 ④ 정산서가 없는 파트너는 0건과 null 기한이다(count가 문자열·bigint로 새지 않는다)', async () => {
    const r = await reader().disputeDueSummary(EMPTY_PROMOTER, NOW);
    expect(r).toEqual(EXPECTED.empty);
    expect(typeof r.dueCount).toBe('number');
  });
});
