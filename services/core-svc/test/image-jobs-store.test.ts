// F-10-2 이미지 작업 저장소의 lease 소유 확인·UUIDv7 ID(계획 docs/review/plans/F-10-2.md §3,
// docs/data.md §2 image_job attempts·id, ADR-0148 결정 8, ADR-0257 결정 2).
// IR-08: lease가 만료돼 다른 파드가 집은 작업을 늦게 저장한 결과가 덮지 않는다.
// IR-12: image_job.id는 만든 시각의 UUIDv7이다(임의 UUIDv4가 아니다).
// Docker 없이 돈다: Drizzle 어댑터는 PgDialect로 보낸 SQL·값을 모으는 가짜 DB로, 메모리 원장은 실제 동작으로 본다.
import type { Database } from '@peaket/platform';
import { uuidv7Time } from '@peaket/platform';
import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, test } from 'vitest';
import { DrizzleImageJobStore } from '../src/modules/catalog/adapters/db/drizzle-image-jobs.js';
import { MemoryImageJobStore } from '../src/modules/catalog/adapters/memory-image-jobs.js';
import type { ImageJobRecord } from '../src/modules/catalog/domain/image-job.js';

const NOW = new Date('2026-12-03T01:00:00.000Z');
const LEASE = new Date(NOW.getTime() + 60_000);
const dialect = new PgDialect();

interface Sent {
  text: string;
  params: unknown[];
}

/** 어댑터가 보낸 질의를 모으는 가짜 DB. update는 rows 없이 rowCount 0을 돌려준다(늦은 저장 거절). */
function fakeDb(): { db: Database; sent: Sent[] } {
  const sent: Sent[] = [];
  const db = {
    db: {
      execute: async (query: unknown) => {
        const { sql, params } = dialect.sqlToQuery(query as never);
        sent.push({ text: sql, params });
        return { rows: [], rowCount: 0 };
      },
    },
    transaction: async () => {
      throw new Error('이 시험에서는 트랜잭션을 쓰지 않는다');
    },
  } as unknown as Database;
  return { db, sent };
}

const record = (o: Partial<ImageJobRecord> = {}): ImageJobRecord => ({
  id: '019b0000-0000-7000-8000-000000000001',
  sourceKey: 'quarantine/production/019b0000-0000-7000-8000-000000000001',
  kind: 'PRODUCTION',
  status: 'SCANNING',
  attempts: 0,
  nextAttemptAt: NOW,
  leaseUntil: LEASE,
  resultStatus: null,
  width: null,
  height: null,
  derivativeKeys: [],
  rejectReason: null,
  createdAt: NOW,
  updatedAt: NOW,
  ...o,
});

describe('F-10-2 이미지 작업 저장소', () => {
  test('F-10-2 늦게 끝난 저장은 집었던 lease가 그대로일 때만 쓰고 다른 파드가 집은 작업을 덮지 않는다 [ASVS v5.0.0-16.5.3]', async () => {
    const { db, sent } = fakeDb();
    const store = new DrizzleImageJobStore(db);
    expect(await store.save(record({ leaseUntil: null }), LEASE)).toBe(false);
    const update = sent.at(-1)!;
    const where = update.text.slice(update.text.search(/\swhere\s/i));
    expect(where, 'lease 소유 조건이 없는 update').toMatch(/"lease_until"\s*=\s*\$\d+/);
    expect(update.params).toContainEqual(LEASE);
    // lease를 넘겨받지 않은 저장(다른 경로)은 예전처럼 id만 본다
    await store.save(record({ leaseUntil: null }));
    const plainWhere = sent.at(-1)!.text.slice(sent.at(-1)!.text.search(/\swhere\s/i));
    expect(plainWhere, 'lease 없는 저장에 조건이 붙었다').not.toMatch(/"lease_until"\s*=\s*\$\d+/);
  });

  test('F-10-2 메모리 작업 원장도 늦은 저장을 거절하고 다른 파드의 lease를 덮지 않는다 [ASVS v5.0.0-16.5.3]', async () => {
    const store = new MemoryImageJobStore();
    const key = 'quarantine/production/019b0000-0000-7000-8000-000000000002';
    await store.enqueue({ sourceKey: key, kind: 'PRODUCTION' }, NOW);
    const [claimed] = await store.leaseDue(NOW, 1, 60_000);
    expect(claimed?.leaseUntil?.getTime()).toBe(LEASE.getTime());
    // 다른 파드가 lease 만료 뒤 같은 작업을 다시 집는다.
    const [other] = await store.leaseDue(new Date(LEASE.getTime() + 1), 1, 60_000);
    expect(other?.leaseUntil?.getTime()).toBe(LEASE.getTime() + 1 + 60_000);
    const saved = await store.save({ ...claimed!, status: 'DONE', resultStatus: 'ACCEPTED', leaseUntil: null }, claimed!.leaseUntil!);
    expect(saved, '늦은 저장이 다른 파드의 작업을 덮었다').toBe(false);
    expect(await store.find(key)).toMatchObject({ status: 'SCANNING', resultStatus: null, leaseUntil: other!.leaseUntil });
  });

  test('F-10-2 image_job id는 만든 시각을 앞 48비트에 둔 UUIDv7이다', async () => {
    const { db, sent } = fakeDb();
    const store = new DrizzleImageJobStore(db);
    await store.enqueue({ sourceKey: 'quarantine/production/019b0000-0000-7000-8000-000000000003', kind: 'PRODUCTION' }, NOW);
    const insert = sent.find((s) => /insert into image_job/i.test(s.text))!;
    const id = insert.params[0] as string;
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(uuidv7Time(id), '만든 시각이 ID에 없다').toBe(NOW.getTime());

    const memory = new MemoryImageJobStore();
    const job = await memory.enqueue({ sourceKey: 'quarantine/production/019b0000-0000-7000-8000-000000000004', kind: 'PRODUCTION' }, NOW);
    expect(job!.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(uuidv7Time(job!.id)).toBe(NOW.getTime());
  });
});
