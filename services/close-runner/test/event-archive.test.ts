// 회차 집계 보관(docs/features/analytics.md §5.5, A-T19, ADR-0726): 언제 굳히나, 멈췄다 잇기, 덮지 않기, 보관 자리 고르기.
// 실제 ClickHouse와 파일로 쓰고 되읽는 끝까지 시험은 data/tests_int/test_close_runner.py다. 여기서 가짜는 ClickHouse의 답뿐이다.
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { archiveStoreFromEnv, folderArchive, s3Archive } from '../src/archive-store.js';
import { archiveEvents, freezable, loadArchivedEvent, manifestKey, readManifest } from '../src/event-archive.js';
import { FakeS3 } from '../../../packages/platform/test/fake-s3.js';

const folders: string[] = [];
const newFolder = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'event-archive-'));
  folders.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const at = (kst: string) => new Date(`${kst}+09:00`);
const text = (s: string) => new TextEncoder().encode(s);
const NONE: ReadonlySet<string> = new Set();
// 금요일에 열고 목요일에 공연한다: R2는 3월 13일 11시, R3는 공연 다음 날 10시다
const REF = { eventId: 'e1', openAt: at('2026-03-06T11:00'), startsAt: at('2026-03-26T19:00') };
const R3_RUN = new Map([['e1', { runId: 'run-1', stage: 'R3' as const }]]);
const FROZEN = at('2026-04-03T10:00');

/** 골드 표 둘을 가진 ClickHouse. 표마다 한 번 실패시킬 수 있다 */
function fakeClickHouse(o: { content?: string; failOnce?: string; tables?: string[] } = {}) {
  let failOnce = o.failOnce;
  const manifest: string[] = [];
  return {
    manifest,
    async query<T>(sql: string): Promise<T[]> {
      if (sql.includes('system.columns')) return (o.tables ?? ['dim_event', 'fct_event_summary', 'current_run']).map((gold_table) => ({ gold_table })) as T[];
      if (sql.includes('FROM gold.archive_manifest')) return [...new Set(manifest)].map((event_id) => ({ event_id })) as T[];
      return [{ n: '1' }] as T[];
    },
    async parquet(_sql: string, params: Record<string, string | number>) {
      const table = String(params.table);
      if (failOnce === table) {
        failOnce = undefined;
        throw new Error('끊김');
      }
      return text(`${table}:${o.content ?? 'rows'}`);
    },
    async command() {},
    async insertJsonEachRow(_table: string, body: string) {
      for (const line of body.trim().split('\n')) manifest.push((JSON.parse(line) as { event_id: string }).event_id);
      return 0;
    },
    async insertParquet() {
      throw new Error('싣지 않아야 한다');
    },
  };
}

describe('회차 집계 보관', () => {
  test('A-T19 ① 공연 뒤 마감까지 끝나고 오픈 결과와 공연 뒤 마감 가운데 늦은 때부터 7일이 지나야 굳힌다', () => {
    const due = (ref: typeof REF, now: Date, current: Parameters<typeof freezable>[1] = R3_RUN) => freezable([ref], current, now, NONE).map((e) => e.runId);
    expect(due(REF, new Date(FROZEN.getTime() - 1))).toEqual([]);
    expect(due(REF, FROZEN)).toEqual(['run-1']);
    expect(due(REF, FROZEN, new Map([['e1', { runId: 'run-1', stage: 'R2' as const }]]))).toEqual([]);
    expect(due(REF, FROZEN, new Map())).toEqual([]);
    // 오픈 이튿날 공연이면 R2(오픈 + 7일)가 더 늦다
    const soon = { ...REF, startsAt: at('2026-03-07T19:00') };
    expect(due(soon, at('2026-03-20T10:59'))).toEqual([]);
    expect(due(soon, at('2026-03-20T11:00'))).toEqual(['run-1']);
  });

  test('A-T19 ② 중간에 멈추면 목록이 없어 보관된 것이 아니고, 다음 실행이 이어 쓴다. 끝난 회차는 다시 쓰지 않는다', async () => {
    const dir = newFolder();
    const store = folderArchive(dir);
    const ch = fakeClickHouse({ failOnce: 'fct_event_summary' });
    const failures: string[] = [];
    const run = () => archiveEvents({ ch, store, now: FROZEN, holidays: NONE, refs: [REF], current: R3_RUN, onError: (id) => failures.push(id) });
    expect(await run()).toEqual({ archived: [], failed: 1 });
    expect([failures, await readManifest(store, 'e1')]).toEqual([['e1'], undefined]);
    expect(await run()).toEqual({ archived: ['e1'], failed: 0 });
    expect((await readManifest(store, 'e1'))!.files.map((f) => f.path)).toEqual(['dim_event', 'fct_event_summary'].map((t) => `gold/${t}/open_month=2026-03/event_id=e1/run_id=run-1.parquet`));
    expect(await run()).toEqual({ archived: [], failed: 0 });
    expect(readdirSync(dir, { recursive: true }).filter((name) => String(name).endsWith('.tmp'))).toEqual([]);
  });

  test('A-T19 ③ 목록까지 썼는데 ClickHouse에 적지 못했으면 파일을 그대로 두고 목록만 옮겨 적는다', async () => {
    const store = folderArchive(newFolder());
    const deps = { store, now: FROZEN, holidays: NONE, refs: [REF], current: R3_RUN, onError: () => {} };
    const lost = { ...fakeClickHouse(), insertJsonEachRow: async () => { throw new Error('끊김'); } };
    expect(await archiveEvents({ ...deps, ch: lost })).toEqual({ archived: [], failed: 1 });
    const later = fakeClickHouse({ content: '그 사이 바뀐 값' });
    expect(await archiveEvents({ ...deps, ch: later })).toEqual({ archived: ['e1'], failed: 0 });
    expect(new TextDecoder().decode(await store.get('gold/dim_event/open_month=2026-03/event_id=e1/run_id=run-1.parquet'))).toBe('dim_event:rows');
    expect(later.manifest).toEqual(['e1', 'e1']);
  });

  test('A-T19 ④ 이미 있는 파일의 내용이 다르면 덮지 않고 그 회차만 실패한다', async () => {
    const store = folderArchive(newFolder());
    const path = 'gold/dim_event/open_month=2026-03/event_id=e1/run_id=run-1.parquet';
    await store.put(path, text('남이 둔 파일'));
    const other = { ...REF, eventId: 'e2' };
    const errors: unknown[] = [];
    const out = await archiveEvents({ ch: fakeClickHouse(), store, now: FROZEN, holidays: NONE, refs: [REF, other], current: new Map([...R3_RUN, ['e2', { runId: 'run-2', stage: 'R3' as const }]]), onError: (_id, e) => errors.push(e) });
    expect(out).toEqual({ archived: ['e2'], failed: 1 });
    expect(errors).toMatchObject([{ name: 'ArchiveMismatch', path }]);
    expect(new TextDecoder().decode(await store.get(path))).toBe('남이 둔 파일');
  });

  test('A-T19 ④-2 보관할 표를 하나도 찾지 못하면 빈 목록을 쓰지 않고 실패한다', async () => {
    const store = folderArchive(newFolder());
    await expect(archiveEvents({ ch: fakeClickHouse({ tables: ['current_run'] }), store, now: FROZEN, holidays: NONE, refs: [REF], current: R3_RUN, onError: () => {} })).rejects.toThrow('골드 표');
    expect(await readManifest(store, 'e1')).toBeUndefined();
  });

  test('A-T19 ⑤ 목록이 없는 회차는 싣지 않는다', async () => {
    expect(await loadArchivedEvent({ ch: fakeClickHouse(), store: folderArchive(newFolder()), eventId: 'e1' })).toBeUndefined();
  });
});

describe('보관 자리', () => {
  test('A-T19 ⑥ 폴더는 있는 파일을 덮지 않고 폴더 밖을 읽거나 쓰지 않는다 [ASVS v5.0.0-5.3.2]', async () => {
    const store = folderArchive(newFolder());
    await store.put('a/b.parquet', text('처음'));
    await expect(store.put('a/b.parquet', text('나중'))).rejects.toMatchObject({ code: 'EEXIST' });
    expect(new TextDecoder().decode(await store.get('a/b.parquet'))).toBe('처음');
    await expect(store.put('../밖.parquet', text('x'))).rejects.toThrow('폴더 밖');
    await expect(store.get(manifestKey('/../../../../밖'))).rejects.toThrow('폴더 밖');
  });

  test('A-T19 ⑦ 버킷에는 없을 때만 쓰라고 하고 바이트의 SHA-256을 함께 보낸다', async () => {
    const s3 = await FakeS3.start();
    process.env.AWS_ACCESS_KEY_ID ??= 'test';
    process.env.AWS_SECRET_ACCESS_KEY ??= 'test';
    try {
      const store = s3Archive({ bucket: 'archive', endpoint: s3.url });
      await store.put('gold/x.parquet', text('abc'));
      expect(s3.puts).toMatchObject([{ bucket: 'archive', key: 'gold/x.parquet', headers: { 'if-none-match': '*', 'x-amz-checksum-sha256': 'ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa0=' } }]);
      s3.answer = () => ({ status: 412, code: 'PreconditionFailed' });
      await expect(store.put('gold/x.parquet', text('abd'))).rejects.toThrow();
    } finally {
      await s3.close();
    }
  });

  test('A-T19 ⑧ 운영은 버킷이 없으면 시작하지 않고, 로컬은 없어도 돌며, 둘을 함께 줄 수 없다', () => {
    expect(archiveStoreFromEnv({ PEAKET_ENV: 'prod' }).error).toContain('PEAKET_CLOSE_ARCHIVE_BUCKET');
    expect(archiveStoreFromEnv({ PEAKET_ENV: 'prod', PEAKET_CLOSE_ARCHIVE_DIR: '/tmp/x' }).error).toContain('PEAKET_CLOSE_ARCHIVE_BUCKET');
    expect(archiveStoreFromEnv({ PEAKET_ENV: 'local' })).toEqual({});
    expect(archiveStoreFromEnv({ PEAKET_CLOSE_ARCHIVE_DIR: newFolder() }).store).toBeDefined();
    expect(archiveStoreFromEnv({ PEAKET_CLOSE_ARCHIVE_BUCKET: 'b', PEAKET_CLOSE_ARCHIVE_DIR: '/tmp/x' }).error).toContain('함께');
  });
});
