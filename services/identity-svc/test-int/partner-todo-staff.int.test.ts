// F-07-12-todo 수락 안 한 스태프 초대 개수 — 실제 PostgreSQL 18(DrizzleStaffAssignmentStore.countPendingInvitations).
// 계획 docs/review/plans/F-07-12-todo.md §1 P-05, §2 AC-04·AC-07, §6. 메모리 짝은 test/partner-todo-staff.test.ts이고 경우는 같은 계약 파일에서 온다.
// 정본: docs/features/identity.md §6.1(현장 스태프 초대).
// 시험 담당이 구현 전에 썼다(ADR-0372). 구현 전에는 countPendingInvitations가 없어 실패한다.
import { createDatabase, fakeClock, type Database } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateIdentity } from '../scripts/migrate.mjs';
import { DrizzleStaffAssignmentStore } from '../src/modules/session/adapters/db/drizzle-staff-assignment-store.js';
import { EMPTY_PROMOTER, EXPECTED, NOW_MS, OTHER_PROMOTER, type PendingInvitationCounter, PROMOTER, seedInvitationCases } from '../test/partner-todo-staff-contract.js';
import { startPostgres, type PostgresContainer } from './postgres.js';

let pg: PostgresContainer;
let database: Database;
let store: DrizzleStaffAssignmentStore & Partial<PendingInvitationCounter>;

beforeAll(async () => {
  pg = await startPostgres();
  await migrateIdentity(pg.url);
  database = createDatabase({ url: pg.url, applicationName: 'identity-f0712todo-staff', max: 4 });
  store = new DrizzleStaffAssignmentStore(database, fakeClock({ now: NOW_MS }));
  await seedInvitationCases(store, async (id, status) => {
    const r = await database.pool.query('update staff_assignment set status = $2 where id = $1', [id, status]);
    if (r.rowCount !== 1) throw new Error(`배정 ${id}의 상태를 바꾸지 못했다`);
  });
}, 180_000);

afterAll(async () => {
  await database?.close().catch(() => {});
  pg?.stop();
});

const counter = (): PendingInvitationCounter => {
  if (typeof store.countPendingInvitations !== 'function') throw new Error('DrizzleStaffAssignmentStore.countPendingInvitations가 없다');
  return { countPendingInvitations: (i) => store.countPendingInvitations!.call(store, i) };
};

describe('F-07-12-todo AC-04 수락 안 한 스태프 초대 개수(실제 PostgreSQL)', () => {
  test('F-07-12-todo AC-04 ① 자기 테넌트의 INVITED·만료 전 초대 2건만 센다(만료 = now·지난 만료·유효 끝 지남·ASSIGNED·REVOKED·EXPIRED 제외)', async () => {
    const n = await counter().countPendingInvitations({ promoterId: PROMOTER, nowMs: NOW_MS });
    expect(n).toBe(EXPECTED.promoter);
    expect(typeof n).toBe('number');
  });

  test('F-07-12-todo AC-04 ② 만료 경계: 만료 = now + 1ms는 세고, 1ms 뒤에는 그 초대가 빠진다', async () => {
    await expect(counter().countPendingInvitations({ promoterId: PROMOTER, nowMs: NOW_MS + 1 })).resolves.toBe(1);
  });

  test('F-07-12-todo AC-04 ③ AC-07 ① 다른 테넌트 초대는 섞이지 않고, 초대가 없는 테넌트는 0이다', async () => {
    await expect(counter().countPendingInvitations({ promoterId: OTHER_PROMOTER, nowMs: NOW_MS })).resolves.toBe(EXPECTED.other);
    await expect(counter().countPendingInvitations({ promoterId: EMPTY_PROMOTER, nowMs: NOW_MS })).resolves.toBe(EXPECTED.empty);
  });
});
