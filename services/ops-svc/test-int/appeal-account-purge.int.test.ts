// 소명 계정 링크(appeal_account) 파기 통합 시험(F-06-4 남은 몫 2026-12-04, GAT-310, R-T30 ① ⑦, ADR-0422 결정 5).
// 실제 PostgreSQL 18(migrateOps, 0060까지)의 DrizzleCsCaseStore로 3년(interval '3 years', 달력 해) 양쪽을 보고,
// 릴레이 프로세스의 정비 일 목록(relay-app.ts가 startOutboxRelayProcess에 넘기는 목록)에 하루 한 번 'appeal-account-purge'가 있어 돌리면 지우는지 본다.
// 정비 DB는 settings-outbox-relay.int.test.ts와 같이 컨테이너의 관리 연결을 쓴다.
// 정본: docs/data.md §6 '소명 본문'(처리를 마치고 3년)·appeal_account('정비 작업이 한다'), ADR-0415 결정 3, ADR-0422 결정 5.
// 3년 경계: 2026-12-04 + 3년 = 2029-12-04, 365일 × 3 = 2029-12-03(윤년 2028-02-29 때문). 둘을 가른다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createDatabase, fakeClock, type Database, type FakeClock, type MaintenanceTask } from '@peaket/platform';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateOps } from '../scripts/migrate.mjs';
import { opsMaintenanceTasks } from '../src/relay-app.js';
import { DrizzleCsCaseStore } from '../src/modules/cases/index.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const MS = 1;
const DAY = 86_400_000;
const LINKED = Date.parse('2026-12-04T06:00:00.000Z');
const LINKED_3Y = Date.parse('2029-12-04T06:00:00.000Z');
const RESOLVED = Date.parse('2027-01-15T03:00:00.000Z');
const RESOLVED_3Y = Date.parse('2030-01-15T03:00:00.000Z');
const BATCH = 10_000;

let container: PostgresContainer | undefined;
let admin: pg.Client;
let db: Database;
let store: DrizzleCsCaseStore;

const links = async (appealIds: readonly string[]) =>
  (await admin.query<{ appeal_id: string }>('select appeal_id from appeal_account where appeal_id = any($1::uuid[]) order by appeal_id', [appealIds])).rows.map((r) => r.appeal_id);
const openCase = async (appealId: string, nowMs = LINKED + 60_000) => (await store.open({ caseId: randomUUID(), kind: 'APPEAL', targetRef: appealId, nowMs, category: 'RESTRICTION' })).caseId;
const resolve = async (caseId: string, atMs: number) => {
  const c = (await store.find(caseId))!;
  expect(await store.update({ ...c, status: 'RESOLVED', resultNote: '소명 처리 끝', resolvedAtMs: atMs, updatedAtMs: atMs, version: c.version + 1 }, c.version)).toBe(true);
};

beforeAll(async () => {
  container = await startPostgres({ name: `peaket-f064-purge-${process.pid}` });
  await migrateOps(container.url);
  admin = new pg.Client({ connectionString: container.url });
  await admin.connect();
  db = createDatabase({ url: container.url, applicationName: 'ops-svc-f064-purge-it', max: 4 });
  store = new DrizzleCsCaseStore(db);
}, 180_000);

afterAll(async () => {
  await admin?.end().catch(() => undefined);
  await db?.close();
  container?.stop();
});

describe('R-T30 ① 세부 7 실제 PostgreSQL에서 소명 계정 링크를 3년 뒤 지운다(ADR-0422 결정 5)', () => {
  test('R-T30 ① 세부 7 해결된 건의 링크는 resolved_at + 3년 − 1ms·1,095일에 남고 정각에 지우며, 건 없는 링크는 created_at 기준 같은 양쪽, 열린 건의 링크는 남는다', async () => {
    const resolvedAppeal = randomUUID();
    const caselessAppeal = randomUUID();
    const openAppeal = randomUUID();
    for (const appealId of [resolvedAppeal, caselessAppeal, openAppeal]) await store.linkAppealAccount({ appealId, accountId: randomUUID(), nowMs: LINKED });
    await resolve(await openCase(resolvedAppeal), RESOLVED);
    await openCase(openAppeal);
    const all = [resolvedAppeal, caselessAppeal, openAppeal];

    expect(await store.purgeAppealAccounts({ nowMs: LINKED + 1_095 * DAY, limit: BATCH })).toBe(0);
    expect(await store.purgeAppealAccounts({ nowMs: LINKED_3Y - MS, limit: BATCH })).toBe(0);
    expect((await links(all)).length).toBe(3);
    // 건 없는 링크는 created_at + 3년 정각에 지운다. 해결된 건의 링크는 resolved_at으로 세므로 아직 남는다
    expect(await store.purgeAppealAccounts({ nowMs: LINKED_3Y, limit: BATCH })).toBe(1);
    expect(await links(all)).toEqual([resolvedAppeal, openAppeal].sort());
    expect(await store.purgeAppealAccounts({ nowMs: RESOLVED + 1_095 * DAY, limit: BATCH })).toBe(0);
    expect(await store.purgeAppealAccounts({ nowMs: RESOLVED_3Y - MS, limit: BATCH })).toBe(0);
    expect(await store.purgeAppealAccounts({ nowMs: RESOLVED_3Y, limit: BATCH })).toBe(1);
    expect(await links(all)).toEqual([openAppeal]);
    // 열린 건의 링크는 5년이 지나도 남는다
    expect(await store.purgeAppealAccounts({ nowMs: Date.parse('2031-12-04T06:00:00.000Z'), limit: BATCH })).toBe(0);
    expect(await links(all)).toEqual([openAppeal]);
  });

  test('R-T30 ① 세부 7 릴레이의 정비 일 목록에 하루 한 번 appeal-account-purge가 있고(Outbox 파티션 일은 그대로), 돌리면 앱 시계로 3년이 지난 링크를 지운다', async () => {
    const clock: FakeClock = fakeClock({ now: Date.parse('2026-12-10T00:00:00.000Z') });
    const tasks: MaintenanceTask[] = opsMaintenanceTasks(db, clock);
    const names = tasks.map((t) => t.name);
    expect(names).toContain('appeal-account-purge');
    expect(names.filter((n) => n.startsWith('outbox-partitions-')).length).toBeGreaterThan(0);
    const purge = tasks.find((t) => t.name === 'appeal-account-purge')!;
    expect(purge.when).toBe('daily');

    const stale = randomUUID();
    const fresh = randomUUID();
    await store.linkAppealAccount({ appealId: stale, accountId: randomUUID(), nowMs: Date.parse('2023-12-01T00:00:00.000Z') });
    await store.linkAppealAccount({ appealId: fresh, accountId: randomUUID(), nowMs: Date.parse('2023-12-20T00:00:00.000Z') });
    await purge.run();
    expect(await links([stale, fresh])).toEqual([fresh]);
  });
});
