// 부정 예매 목록의 쪽 넘김(FIX-fraud-list-paging-2026-12-24, FX-T12·FX-T13·FX-T20, docs/api/guidelines.md §4 커서).
// 후보 묶음·증거 묶음·외부 게시물·기한이 온 승인을, 정렬 차례와 ID 차례가 다르게 넣고 어느 쪽 크기로 넘겨도 한 번씩 정렬대로 나오는지 본다.
// 단위 시험이 쓰는 메모리 저장소도 같은 자료로 돌린다. 사건 목록은 fraud-case-paging.int.test.ts가 본다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createDatabase, type Database } from '@peaket/platform';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateOps } from '../scripts/migrate.mjs';
import {
  DrizzleFraudApprovalStore,
  DrizzleFraudEvidenceStore,
  DrizzleInvestigationStore,
  type FraudClusterRecord,
  MemoryFraudApprovalStore,
  MemoryInvestigationStore,
} from '../src/modules/investigations/index.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const EVENT = randomUUID();
const OTHER_EVENT = randomUUID();
const NOW = Date.parse('2026-12-01T00:00:00.000Z');
const idAt = (n: number): string => `0194b210-0000-4000-8000-${String(n).padStart(12, '0')}`;
const LIMITS = [1, 2, 3, 5, 20];

let container: PostgresContainer;
let database: Database;
let raw: pg.Client;

beforeAll(async () => {
  container = await startPostgres();
  await migrateOps(container.url);
  raw = new pg.Client({ connectionString: container.url });
  await raw.connect();
  database = createDatabase({ url: container.url, applicationName: 'fraud-list-paging', max: 2 });
}, 180_000);

afterAll(async () => {
  await raw?.end();
  await database?.close();
  container?.stop();
});

type Page<T> = { items: readonly T[]; nextCursor: string | null };
async function readPages<T>(read: (cursor: string | undefined) => Promise<Page<T>>): Promise<T[]> {
  const seen: T[] = [];
  let cursor: string | undefined;
  // 커서가 앞으로 가지 않으면 끝나지 않으므로 쪽 수를 막는다
  for (let n = 0; n < 30; n += 1) {
    const page = await read(cursor);
    seen.push(...page.items);
    if (page.nextCursor === null) return seen;
    cursor = page.nextCursor;
  }
  throw new Error('쪽 넘김이 끝나지 않는다');
}

describe('FIX-fraud-list-paging 후보 묶음 목록', () => {
  // [ID, 점수 범주, 구매 수, 한도, 만든 시각(초)]. 비율은 9:4, 8:2(=4), 4:1(=4), 7:4, 6:4, 6:4, 1:4다
  const ROWS = [
    [1, 'LOW', 9, 4, 0],
    [2, 'HIGH', 8, 2, 1],
    [3, 'LOW', 4, 1, 1],
    [4, 'HIGH', 7, 4, 3],
    [5, 'MEDIUM', 6, 4, 9],
    [6, 'MEDIUM', 6, 4, 5],
    [7, 'HIGH', 1, 4, 6],
  ] as const;
  const EXPECTED = {
    SCORE_DESC: [2, 4, 7, 5, 6, 1, 3],
    PURCHASE_RATIO_DESC: [2, 3, 1, 4, 5, 6, 7],
    LATEST: [5, 7, 6, 4, 2, 3, 1],
  } as const;
  const cluster = (id: string, eventId: string, generation: number, r: (typeof ROWS)[number]): FraudClusterRecord => ({
    clusterId: id,
    eventId,
    generation,
    scoreBand: r[1],
    accountCount: 0,
    purchaseCount: r[2],
    limitPerPerson: r[3],
    sharedAttributes: [],
    signals: [],
    snapshotVersion: 1,
    createdAtMs: NOW + r[4] * 1_000,
    members: [],
  });
  const memory = new MemoryInvestigationStore();
  const store = (name: string) => (name === '메모리' ? memory : new DrizzleInvestigationStore(database));

  beforeAll(async () => {
    for (const s of [memory, store('PostgreSQL')]) {
      await s.putClusters(EVENT, 1, ROWS.map((r) => cluster(idAt(r[0]), EVENT, 1, r)), 'v1');
      await s.putClusters(EVENT, 2, [cluster(idAt(50), EVENT, 2, ROWS[0])], 'v1');
      await s.putClusters(OTHER_EVENT, 1, [cluster(idAt(60), OTHER_EVENT, 1, ROWS[0])], 'v1');
    }
  });

  for (const name of ['PostgreSQL', '메모리']) {
    for (const sort of ['SCORE_DESC', 'PURCHASE_RATIO_DESC', 'LATEST'] as const) {
      test(`FX-T12 90 ${name} ${sort}: 어느 쪽 크기로 넘겨도 정렬대로 한 번씩 나온다`, async () => {
        for (const limit of LIMITS) {
          const got = await readPages((cursor) => store(name).listClusters({ eventId: EVENT, generation: 1, sort, limit, ...(cursor ? { cursor } : {}) }));
          expect(got.map((c) => c.clusterId), `쪽 크기 ${limit}`).toEqual(EXPECTED[sort].map(idAt));
        }
      });
    }

    test(`FX-T12 91 ${name}: 모르는 묶음, 다른 판·다른 회차의 묶음을 커서로 주면 오류다`, async () => {
      for (const cursor of [randomUUID(), 'not-a-cursor', idAt(50), idAt(60)]) {
        await expect(store(name).listClusters({ eventId: EVENT, generation: 1, sort: 'SCORE_DESC', limit: 5, cursor }), cursor).rejects.toMatchObject({ code: 'LIST_CURSOR_INVALID' });
      }
    });
  }
});

describe('FIX-fraud-list-paging 증거 묶음·외부 게시물 목록', () => {
  // 최신순 기대 차례. 2·3은 같은 시각, 4·5는 DB에서만 구별되는 마이크로초 차이다
  const CREATED: readonly (readonly [number, string])[] = [
    [1, '00:00:09'],
    [6, '00:00:08'],
    [2, '00:00:07'],
    [3, '00:00:07'],
    [5, '00:00:06.000200'],
    [4, '00:00:06.000100'],
  ];
  const store = () => new DrizzleFraudEvidenceStore(database);

  beforeAll(async () => {
    for (const [n, at] of CREATED) {
      const created = `2026-12-01T${at}Z`;
      const caseId = randomUUID();
      await raw.query(
        `INSERT INTO fraud_case (id, event_id, cluster_id, status, reason_category, assignee_id, cancel_deadline_at, outcome_label, version, created_at)
         VALUES ($1, $2, $3, 'ACTIONED', 'MACRO_BOT', $4, '2027-01-01T00:00:00Z', 'NONE', 1, $5)`,
        [caseId, EVENT, randomUUID(), randomUUID(), created],
      );
      await raw.query(
        `INSERT INTO evidence_bundle (id, case_id, event_id, status, snapshot_hash, queries, s3_prefix, hold_reason, created_at, files)
         VALUES ($1, $2, $3, 'BUILDING', $4, '{}', 'evidence/x/', 'OBJECTION', $5, '[]')`,
        [idAt(n), caseId, EVENT, Buffer.alloc(32, 1), created],
      );
      await raw.query(
        `INSERT INTO external_post (id, event_id, url, site, captured_at, source, mask_regions, capture_key, capture_sha256, scan_status, matched_ticket_ids, registered_by, created_at)
         VALUES ($1, $2, 'https://example.com/p', 'example.com', $3, 'MANUAL', '[]', 'captures/x/original.png', $4, 'CLEAN', '[]', $5, $3)`,
        [idAt(n), EVENT, created, Buffer.alloc(32, 1), randomUUID()],
      );
    }
  });

  test('FX-T13 90 PostgreSQL: 증거 묶음을 어느 쪽 크기로 넘겨도 최신순으로 한 번씩 나온다', async () => {
    for (const limit of LIMITS) {
      const got = await readPages((cursor) => store().listBundles({ eventId: EVENT, limit, ...(cursor ? { cursor } : {}) }));
      expect(got.map((b) => b.bundleId), `쪽 크기 ${limit}`).toEqual(CREATED.map(([n]) => idAt(n)));
    }
  });

  test('FX-T20 90 PostgreSQL: 외부 게시물을 어느 쪽 크기로 넘겨도 최신순으로 한 번씩 나온다', async () => {
    for (const limit of LIMITS) {
      const got = await readPages((cursor) => store().listPosts({ eventId: EVENT, limit, ...(cursor ? { cursor } : {}) }));
      expect(got.map((p) => p.postId), `쪽 크기 ${limit}`).toEqual(CREATED.map(([n]) => idAt(n)));
    }
  });

  test('FX-T13 91 PostgreSQL: 모르는 커서나 다른 회차에서 쓴 커서는 두 목록 모두 오류다', async () => {
    for (const q of [{ eventId: EVENT, cursor: randomUUID() }, { eventId: EVENT, cursor: 'not-a-cursor' }, { eventId: OTHER_EVENT, cursor: idAt(1) }]) {
      await expect(store().listBundles({ ...q, limit: 5 })).rejects.toMatchObject({ code: 'LIST_CURSOR_INVALID' });
      await expect(store().listPosts({ ...q, limit: 5 })).rejects.toMatchObject({ code: 'LIST_CURSOR_INVALID' });
    }
  });
});

describe('FIX-fraud-list-paging 기한이 온 승인', () => {
  // [ID, 기한(초), 상태]. 기한이 이른 승인이 가장 늦게 만들어졌다. 30은 기한 전, 31은 이미 끝난 승인이다
  const ROWS = [
    [21, 5, 'PENDING_APPROVAL'],
    [22, 3, 'FAILED'],
    [23, 3, 'PENDING_APPROVAL'],
    [24, 1, 'PENDING_APPROVAL'],
    [30, 11, 'PENDING_APPROVAL'],
    [31, 2, 'REJECTED'],
  ] as const;
  const memory = new MemoryFraudApprovalStore();

  beforeAll(async () => {
    for (const [n, due, status] of ROWS) {
      const dueAtMs = NOW + due * 1_000;
      await raw.query(
        `INSERT INTO approval_request (id, kind, target_ref, fraud_action, reason_code, reason_text, requested_by, requester_role, required_approvals, status, due_at, created_at, updated_at, version)
         VALUES ($1, 'FRAUD_ACTION', $2, 'RESTRICT', 'FRAUD_ACTION', '시험', $3, 'commander', 2, $4, $5, $6, $6, 1)`,
        [idAt(n), randomUUID(), randomUUID(), status, new Date(dueAtMs), new Date(NOW - due * 1_000)],
      );
      memory.records.set(idAt(n), { approvalId: idAt(n), dueAtMs, status } as never);
    }
  });

  for (const name of ['PostgreSQL', '메모리']) {
    test(`FX-T12 92 ${name}: 기한이 온 열린 승인만 기한 순으로, 쪽을 넘겨도 한 번씩 나온다`, async () => {
      const store = name === '메모리' ? memory : new DrizzleFraudApprovalStore(database);
      for (const limit of [1, 2, 3, 10]) {
        const got: string[] = [];
        let after: { dueAtMs: number; approvalId: string } | undefined;
        for (let n = 0; n < 10; n += 1) {
          const page = await store.listDue({ status: ['PENDING_APPROVAL', 'FAILED'], dueToMs: NOW + 5_000, limit, ...(after ? { after } : {}) });
          got.push(...page.map((r) => r.approvalId));
          const last = page.at(-1);
          if (!last) break;
          after = { dueAtMs: last.dueAtMs, approvalId: last.approvalId };
        }
        expect(got, `쪽 크기 ${limit}`).toEqual([24, 22, 23, 21].map(idAt));
      }
    });
  }
});
