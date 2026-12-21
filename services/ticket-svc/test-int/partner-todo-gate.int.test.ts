// F-07-12-todo 받은 회차들의 미처리 이상 표시 개수 — 실제 PostgreSQL 18(DrizzleScannerGateStore.countOpenFlags).
// 계획 docs/review/plans/F-07-12-todo.md §1 P-03, §2 AC-03, §6. 메모리 짝은 test/partner-todo-gate.test.ts이고 경우는 같은 계약 파일에서 온다.
// 시험 담당이 구현 전에 썼다(ADR-0372). 구현 전에는 countOpenFlags가 없어 실패한다.
import { createDatabase, type Database } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateTicket } from '../scripts/migrate.mjs';
import { DrizzleScannerGateStore } from '../src/modules/scanner/adapters/db/drizzle-scanner-gate-store.js';
import { EXPECTED, MINE_A, MINE_B, type OpenFlagCounter, OTHERS, QUIET, seedFlagCases } from '../test/partner-todo-gate-contract.js';
import { startPostgres, type PostgresContainer } from './postgres.js';

let pg: PostgresContainer;
let database: Database;
let store: DrizzleScannerGateStore & Partial<OpenFlagCounter>;

beforeAll(async () => {
  pg = await startPostgres();
  await migrateTicket(pg.url);
  database = createDatabase({ url: pg.url, applicationName: 'ticket-svc-f0712todo-gate', max: 4 });
  store = new DrizzleScannerGateStore(database);
  await seedFlagCases(async (f) => {
    await database.pool.query("insert into gate_flag (id, event_id, ticket_id, kind, awareness, status, created_at) values ($1, $2, $3, 'DUPLICATE', 'CONCURRENT', $4, $5)", [
      f.flagId,
      f.eventId,
      f.ticketId,
      f.status,
      new Date(f.createdAtMs),
    ]);
  });
}, 180_000);

afterAll(async () => {
  await database?.close().catch(() => {});
  pg?.stop();
});

const counter = (): OpenFlagCounter => {
  if (typeof store.countOpenFlags !== 'function') throw new Error('DrizzleScannerGateStore.countOpenFlags가 없다');
  return { countOpenFlags: (ids) => store.countOpenFlags!.call(store, ids) };
};

describe('F-07-12-todo AC-03 받은 회차의 미처리 이상 표시 개수(실제 PostgreSQL)', () => {
  test('F-07-12-todo AC-03 ① 받은 회차 둘의 OPEN 3건만 센다(OK·SUSPECT·UNDETERMINED와 목록 밖 다른 파트너 회차 제외)', async () => {
    const n = await counter().countOpenFlags([MINE_A, MINE_B]);
    expect(n).toBe(EXPECTED.mine);
    expect(typeof n).toBe('number');
  });

  test('F-07-12-todo AC-03 ② 목록에 든 회차만 센다: 하나만 넘기면 그 회차 몫, 표시 없는 회차는 0', async () => {
    await expect(counter().countOpenFlags([MINE_A])).resolves.toBe(EXPECTED.mineA);
    await expect(counter().countOpenFlags([QUIET])).resolves.toBe(EXPECTED.quiet);
    await expect(counter().countOpenFlags([OTHERS])).resolves.toBe(EXPECTED.others);
  });

  test('F-07-12-todo AC-03 ④ 회차 500개를 한 번에 넘겨도 한 쿼리로 센다(목록 안 회차만)', async () => {
    const many = [MINE_A, MINE_B, ...Array.from({ length: 498 }, (_, i) => `0194f0c1-0000-7000-8000-${String(i + 1).padStart(12, '0')}`)];
    await expect(counter().countOpenFlags(many)).resolves.toBe(EXPECTED.mine);
  });
});
