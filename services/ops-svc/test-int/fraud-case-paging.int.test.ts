// 부정 예매 사건 목록의 쪽 넘김(FIX-case-list-cursor-2026-12-24, FX-T12, docs/api/guidelines.md §4 커서).
// 실제 PostgreSQL에 만든 차례와 ID 차례가 다른 사건을 넣고, 어느 쪽 크기로 넘겨도 사건이 한 번씩만 나오는지 본다.
// 메모리 저장소도 같은 자료로 돌린다(단위 시험이 쓰는 가짜가 실제와 다르게 움직이지 않게).
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createDatabase, type Database } from '@peaket/platform';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateOps } from '../scripts/migrate.mjs';
import { DrizzleInvestigationStore, type InvestigationStore, MemoryInvestigationStore } from '../src/modules/investigations/index.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const EVENT = randomUUID();
const OTHER_EVENT = randomUUID();
/** 뒤에 만든 사건일수록 ID가 작다. 차례가 다른 것이 결함의 조건이다 */
const idAt = (n: number): string => `0194b210-0000-4000-8000-${String(1_000 - n).padStart(12, '0')}`;
// 다섯은 시각이 다르고, 셋은 같은 시각이고, 마지막 둘은 DB에서만 구별되는 마이크로초 차이다
const CREATED = ['00:00:00', '00:00:01', '00:00:02', '00:00:03', '00:00:04', '00:01:00', '00:01:00', '00:01:00', '00:02:00.000100', '00:02:00.000200'];

let container: PostgresContainer;
let database: Database;
let raw: pg.Client;
let drizzle: DrizzleInvestigationStore;
const memory = new MemoryInvestigationStore();

beforeAll(async () => {
  container = await startPostgres();
  await migrateOps(container.url);
  raw = new pg.Client({ connectionString: container.url });
  await raw.connect();
  database = createDatabase({ url: container.url, applicationName: 'fraud-case-paging', max: 2 });
  drizzle = new DrizzleInvestigationStore(database);
  const insert = async (id: string, eventId: string, created: string, status: string) =>
    raw.query(
      `INSERT INTO fraud_case (id, event_id, cluster_id, status, reason_category, assignee_id, cancel_deadline_at, outcome_label, version, created_at)
       VALUES ($1, $2, $3, $4, 'MACRO_BOT', $5, '2027-01-01T00:00:00Z', 'NONE', 1, $6)`,
      [id, eventId, randomUUID(), status, randomUUID(), `2026-12-01T${created}Z`],
    );
  for (const [n, created] of CREATED.entries()) await insert(idAt(n), EVENT, created, n % 2 === 0 ? 'ACTIONED' : 'CLEARED');
  await insert(randomUUID(), OTHER_EVENT, '00:00:02', 'ACTIONED');
  for (const c of (await drizzle.listCases({ limit: 100 })).items) await memory.putCase(c);
}, 180_000);

afterAll(async () => {
  await raw?.end();
  await database?.close();
  container?.stop();
});

async function readAll(store: InvestigationStore, q: { status?: ('ACTIONED' | 'CLEARED')[]; limit: number }): Promise<string[]> {
  const seen: string[] = [];
  let cursor: string | undefined;
  // 커서가 앞으로 가지 않으면 끝나지 않으므로 쪽 수를 막는다
  for (let page = 0; page < 30; page += 1) {
    const out = await store.listCases({ eventId: EVENT, ...q, ...(cursor === undefined ? {} : { cursor }) });
    seen.push(...out.items.map((c) => c.caseId));
    if (out.nextCursor === null) return seen;
    cursor = out.nextCursor;
  }
  throw new Error('쪽 넘김이 끝나지 않는다');
}

describe('FIX-case-list-cursor 사건 목록 쪽 넘김', () => {
  for (const name of ['PostgreSQL', '메모리'] as const) {
    const store = () => (name === '메모리' ? memory : drizzle);

    test(`FX-T12 ㊿ ${name}: 만든 차례와 ID 차례가 달라도, 같은 시각에 만든 사건이 쪽 경계에 걸려도 모든 사건이 한 번씩 나온다`, async () => {
      const all = CREATED.map((_, n) => idAt(n));
      for (const limit of [1, 2, 3, 4, 7, 10]) {
        const got = await readAll(store(), { limit });
        expect([...got].sort(), `쪽 크기 ${limit}`).toEqual([...all].sort());
        // 만든 시각 순이고, 시각이 다른 앞 다섯의 차례는 정해져 있다
        expect(got.slice(0, 5), `쪽 크기 ${limit}`).toEqual(all.slice(0, 5));
      }
      expect((await readAll(store(), { status: ['ACTIONED'], limit: 2 })).sort()).toEqual(all.filter((_, n) => n % 2 === 0).sort());
    });

    test(`FX-T12 ㊾ ${name}: 이미 나간 커서(사건 ID)는 그 사건 다음부터 잇고, 모르는 커서는 빈 쪽이 아니라 오류다`, async () => {
      const page = await store().listCases({ eventId: EVENT, limit: 20, cursor: idAt(1) });
      expect(page.items.slice(0, 3).map((c) => c.caseId)).toEqual([idAt(2), idAt(3), idAt(4)]);
      expect(page.items).toHaveLength(CREATED.length - 2);
      for (const cursor of [randomUUID(), 'not-a-cursor']) {
        await expect(store().listCases({ eventId: EVENT, limit: 20, cursor }), cursor).rejects.toMatchObject({ code: 'CASE_CURSOR_INVALID' });
      }
    });
  }

  test('FX-T12 ㊽ 쪽을 넘기는 사이 앞쪽 사건의 상태가 바뀌어도 남은 사건을 건너뛰지 않는다', async () => {
    const first = await drizzle.listCases({ eventId: EVENT, status: ['ACTIONED'], limit: 2 });
    expect(first.items.map((c) => c.caseId)).toEqual([idAt(0), idAt(2)]);
    await raw.query("UPDATE fraud_case SET status = 'REVERSED' WHERE id = $1", [idAt(2)]);
    try {
      const next = await drizzle.listCases({ eventId: EVENT, status: ['ACTIONED'], limit: 2, cursor: first.nextCursor! });
      expect(next.items[0]!.caseId).toBe(idAt(4));
    } finally {
      await raw.query("UPDATE fraud_case SET status = 'ACTIONED' WHERE id = $1", [idAt(2)]);
    }
  });
});
