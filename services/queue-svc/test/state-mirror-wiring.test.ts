// 대기 상태 파일 사본의 조립(docs/features/queue-admission.md Q-T72 ①⑤⑦, §4 'S3 사본', ADR-0456 결정 9, 계획 docs/review/plans/HOT-012-edge-adapters.md §2.2).
// AppModule에 넘긴 저장소(공용 S3 어댑터, 흉내 S3)와 실패 신호가 실제로 대기 상태 파일 쪽까지 닿는지 본다. 주기·임대 규칙은 test/state-mirror.test.ts가 본다.
// 시작 파일이 정하는 값(마감 2초·시도 1)은 test-int/start-edge-writer.int.test.ts가 실제 start()로 본다.
import 'reflect-metadata';
import { Writable } from 'node:stream';
import * as platform from '@peaket/platform';
import { createService, fakeClock } from '@peaket/platform';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { FakeS3 } from '../../../packages/platform/test/fake-s3.js';
import { AppModule } from '../src/app.module.js';
import { MemoryEventSchedules } from '../src/modules/entry/adapters/memory-entry-store.js';
import { StateFiles } from '../src/modules/state/application/state-files.js';
import { MemoryStateSnapshots } from '../src/modules/state/index.js';
import { newEvent, openSchedule, recordingRisk, tokens } from './support.js';

interface Store {
  put(i: { key: string; body: string; contentType: string; cacheControl: string; expiresAtMs?: number }): Promise<void>;
  close(): void;
}
type FromEnv = (env: Record<string, string | undefined>, o: { keyPattern: RegExp; deadlineMs: number; maxAttempts: number }) => Store | undefined;

const T = Date.parse('2026-12-14T01:00:00Z');
const open: (() => void | Promise<void>)[] = [];
beforeEach(() => {
  vi.stubEnv('AWS_ACCESS_KEY_ID', 'test');
  vi.stubEnv('AWS_SECRET_ACCESS_KEY', 'test');
});
afterEach(async () => {
  while (open.length) await open.pop()!();
  vi.unstubAllEnvs();
});

async function app() {
  const fromEnv = (platform as unknown as { queueFilesStoreFromEnv?: FromEnv }).queueFilesStoreFromEnv;
  if (!fromEnv) throw new Error('구현 없음: @peaket/platform이 queueFilesStoreFromEnv를 내놓지 않는다');
  const s3 = await FakeS3.start();
  open.push(() => s3.close());
  const mirrorStore = fromEnv(
    { PEAKET_ENV: 'ci', PEAKET_QUEUE_FILES_BUCKET: 'peaket-queue-files', PEAKET_QUEUE_FILES_S3_ENDPOINT: s3.url },
    { keyPattern: /^queue\/fallback\/v1\/queues\/[A-Za-z0-9_-]{1,64}\/segment-states\/[0-9]+\.json$/, deadlineMs: 10_000, maxAttempts: 1 },
  )!;
  open.push(() => mirrorStore.close());
  let failed = 0;
  const schedules = new MemoryEventSchedules();
  const snapshots = new MemoryStateSnapshots();
  const state = { autoTick: false, mirrorStore, mirrorSignals: { failed: () => void failed++ } };
  const svc = await createService({
    name: 'queue-svc',
    module: AppModule.register({ memory: true, schedules, snapshots, tokens, risk: recordingRisk(), state }),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: T + 10 }),
    logDestination: new Writable({ write: (_c, _e, cb) => cb() }),
  });
  open.push(() => svc.close());
  const eventId = newEvent();
  await schedules.set(eventId, openSchedule(T));
  snapshots.set(eventId, { seq: 1_500, serving: 10 });
  const get = async () => (await svc.http.inject({ method: 'GET', url: `/v1/queues/${eventId}/segment-states/0.json` })).payload;
  // 처음 물어 이 회차를 켠다
  await get();
  const files = svc.app.get(StateFiles);
  const tick = async (at: number) => {
    await files.tick(at);
    await files.mirrorsSettled();
  };
  return { s3, eventId, get, tick, failed: () => failed, key: `queue/fallback/v1/queues/${eventId}/segment-states/0.json` };
}

// 시험마다 서비스를 띄운다. 기계가 바쁘면 첫 조립이 기본 한도 5초를 넘어 30초로 둔다(판정 값이 아니다)
describe('대기 상태 파일 사본의 조립', () => {
  test('Q-T72 ①⑦ AppModule에 넘긴 저장소로, 초 경계마다 원본과 같은 본문의 객체가 생긴다. Expires는 임박 구간에만 있다', async () => {
    const a = await app();
    // (초 + 50) % 10 = 0인 경계라 먼 구간 50도 함께 쓴다
    await a.tick(T + 10_000);
    const near = a.s3.objects.get(a.key);
    expect(near?.body).toBe(await a.get());
    expect(near!.headers).toMatchObject({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public', expires: 'Mon, 14 Dec 2026 01:00:11 GMT' });
    const far = a.s3.objects.get(a.key.replace('/0.json', '/50.json'));
    expect(far!.headers['cache-control']).toBe('public, max-age=1, stale-while-revalidate=2');
    expect(far!.headers.expires).toBeUndefined();
    expect(a.failed()).toBe(0);
  }, 30_000);

  test('[ASVS v5.0.0-16.5.2] Q-T72 ⑦ 사본 쓰기가 실패하면 실패 신호가 PUT마다 한 번 불리고, 파일은 계속 새로 나가며, 다음 경계에 다시 쓴다', async () => {
    const a = await app();
    a.s3.answer = () => ({ status: 503, code: 'SlowDown' });
    await a.tick(T + 1_000);
    expect(a.s3.puts.length).toBeGreaterThan(0);
    expect(a.failed()).toBe(a.s3.puts.length);
    expect(a.s3.objects.size).toBe(0);
    expect(JSON.parse(await a.get())).toMatchObject({ generatedAtMs: T + 1_000 });
    a.s3.answer = () => undefined;
    const before = a.failed();
    await a.tick(T + 2_000);
    expect(JSON.parse(a.s3.objects.get(a.key)!.body)).toMatchObject({ generatedAtMs: T + 2_000 });
    expect(a.failed()).toBe(before);
  }, 30_000);
});
