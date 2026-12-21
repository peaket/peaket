// F-07-12-todo 이상 표시 대상 회차 읽기 — 실제 PostgreSQL 18(DrizzleCatalogRepository.partnerTodoEventIds).
// 계획 docs/review/plans/F-07-12-todo.md §2 AC-07·AC-10, §5, §6. 메모리 짝은 test/partner-todo.http.test.ts 'AC-10 ④'이고,
// 대상 테넌트의 회차 경우는 둘이 같은 계약 파일 test/partner-todo-event-ids-contract.ts에서 가져온다(시험 리뷰 RV-01).
// 결정 ADR-0506 결정 2: 대상은 그 테넌트의 앞으로 있을 회차와 끝난 지 30일 [가정] 안 회차, 많아야 500개 [가정].
// 운영 연결(core_app·core_partner 역할, 행 보안 켜짐)로 읽는다. 시험 담당이 구현 전에 썼다(ADR-0372). 구현 전에는 메서드가 없어 실패한다.
import 'reflect-metadata';
import { createDatabase, type Database, ensureOutboxPartitions, fakeClock, systemClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateCore } from '../scripts/migrate.mjs';
import { DrizzleCatalogRepository } from '../src/modules/catalog/adapters/db/drizzle-catalog-repository.js';
import { event, place, production, promoter } from '../src/modules/catalog/adapters/db/schema.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { loginFor } from './roles.js';
import { EVENT_WINDOW_CASES, TODO_NOW_MS } from '../test/partner-todo-event-ids-contract.js';

const NOW = TODO_NOW_MS;
const DAY = 86_400_000;
const HOUR = 3_600_000;
const T = randomUUID(); // 대상 테넌트
const OTHER = randomUUID(); // 다른 테넌트
const LONELY = randomUUID(); // 대상 회차가 없는 테넌트
const BIG = randomUUID(); // 대상 회차 501개
const PLACE = randomUUID();
/** 계약 경우마다 회차 ID 하나(대상 테넌트 T) */
const CASE_IDS = EVENT_WINDOW_CASES.map(() => randomUUID());
const TARGET_IDS = CASE_IDS.filter((_, i) => EVENT_WINDOW_CASES[i]!.target);
const E_OTHER = randomUUID();
const E_LONELY_OLD = randomUUID();

let pg: PostgresContainer;
let admin: Database;
let app: Database;
let partner: Database;
type Reader = { partnerTodoEventIds?: (tenantId: string, now: Date) => Promise<string[]> };
let repo: DrizzleCatalogRepository & Reader;

const seller = (id: string, n: number) => ({
  id,
  legalName: `(주)할일${n}`,
  representative: '대표',
  address: '서울 어딘가',
  phone: '02-0000-0000',
  email: `todo${n}@example.test`,
  businessRegNo: `123-45-6789${n}`,
  mailOrderReportNo: `2026-서울-000${n}`,
  exemptionBasis: null,
  verifiedAt: new Date('2026-10-01T00:00:00Z'),
});
const ev = (id: string, productionId: string, promoterId: string, startsAt: number, endsAt: number) => ({
  id,
  productionId,
  promoterId,
  venueId: null,
  openAt: new Date(startsAt - 30 * DAY),
  startsAt: new Date(startsAt),
  endsAt: new Date(endsAt),
});

beforeAll(async () => {
  pg = await startPostgres();
  await migrateCore(pg.url);
  admin = createDatabase({ url: pg.url, applicationName: 'core-svc-f0712todo', max: 4 });
  await ensureOutboxPartitions(admin, systemClock);
  app = await loginFor(admin, pg, 'core_app_login', 'core_app', 2);
  partner = await loginFor(admin, pg, 'core_partner_login', 'core_partner', 2);
  repo = new DrizzleCatalogRepository(app, partner, fakeClock({ now: NOW }));

  await admin.db.insert(promoter).values([seller(T, 1), seller(OTHER, 2), seller(LONELY, 3), seller(BIG, 4)]);
  await admin.db.insert(place).values({ id: PLACE, name: '할일홀', address: '서울 어딘가 1', region: '서울', createdBy: randomUUID() });
  const [pT, pO, pL, pB] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  await admin.db.insert(production).values([
    { id: pT, promoterId: T, placeId: PLACE, title: '할일 공연', genre: '콘서트', saleReview: 'APPROVED', saleApprovedAt: new Date('2026-10-01T00:00:00Z') },
    { id: pO, promoterId: OTHER, placeId: PLACE, title: '다른 공연', genre: '콘서트', saleReview: 'APPROVED', saleApprovedAt: new Date('2026-10-01T00:00:00Z') },
    { id: pL, promoterId: LONELY, placeId: PLACE, title: '지난 공연', genre: '콘서트', saleReview: 'APPROVED', saleApprovedAt: new Date('2026-10-01T00:00:00Z') },
    { id: pB, promoterId: BIG, placeId: PLACE, title: '큰 공연', genre: '콘서트', saleReview: 'APPROVED', saleApprovedAt: new Date('2026-10-01T00:00:00Z') },
  ]);
  await admin.db.insert(event).values([
    ...EVENT_WINDOW_CASES.map((c, i) => ev(CASE_IDS[i]!, pT, T, NOW + c.startOffsetMs, NOW + c.endOffsetMs)),
    ev(E_OTHER, pO, OTHER, NOW + 5 * DAY, NOW + 5 * DAY + 2 * HOUR),
    ev(E_LONELY_OLD, pL, LONELY, NOW - 40 * DAY - 2 * HOUR, NOW - 40 * DAY),
    ...Array.from({ length: 501 }, (_, i) => ev(randomUUID(), pB, BIG, NOW + (i + 1) * HOUR, NOW + (i + 2) * HOUR)),
  ]);
}, 180_000);

afterAll(async () => {
  await app?.close();
  await partner?.close();
  await admin?.close();
  pg?.stop();
});

const read = (tenantId: string): Promise<string[]> => {
  if (typeof repo.partnerTodoEventIds !== 'function') throw new Error('DrizzleCatalogRepository.partnerTodoEventIds가 없다');
  return repo.partnerTodoEventIds.call(repo, tenantId, new Date(NOW));
};

describe('F-07-12-todo AC-10 이상 표시 대상 회차(실제 PostgreSQL)', () => {
  test('F-07-12-todo AC-10 ⑤ 테넌트의 앞으로 있을·공연 중·끝난 지 30일 안 회차만 준다(끝 시각 기준, 31일 전·다른 테넌트 제외)', async () => {
    const ids = await read(T);
    expect(new Set(ids)).toEqual(new Set(TARGET_IDS));
    expect(ids).toHaveLength(TARGET_IDS.length);
  });

  test('F-07-12-todo AC-10 ⑥ AC-07 ⑥ 대상 회차가 없는 테넌트는 빈 목록이고, 다른 테넌트 회차가 새지 않는다', async () => {
    await expect(read(LONELY)).resolves.toEqual([]);
    await expect(read(OTHER)).resolves.toEqual([E_OTHER]);
  });

  test('F-07-12-todo AC-10 ⑦ 대상이 500개를 넘으면 넘는 것을 알 만큼(501개 이상) 주고, 모두 그 테넌트 회차다', async () => {
    const ids = await read(BIG);
    expect(ids.length).toBeGreaterThan(500);
    const owners = await admin.pool.query<{ promoter_id: string }>('select distinct promoter_id from event where id = any($1::uuid[])', [ids]);
    expect(owners.rows.map((r) => r.promoter_id)).toEqual([BIG]);
  });
});
