// OPS-210 통계작성 가명정보 처리 기록 받기(POST /internal/v1/ops/pseudonymization-log).
// 내부 토큰·본문 모양·멱등·개인정보 없음을 고정한다. 실제 PostgreSQL은 test-int/migration에서 본다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createService, fakeClock } from '@peaket/platform';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryStatisticsLogStore, STATISTICS_RETENTION_MS } from '../src/modules/statistics-log/index.js';
import { FakeIdentity, quiet } from './support.js';

const NOW = Date.parse('2026-12-03T07:00:00.000Z');
const opened: Array<Awaited<ReturnType<typeof createService>>> = [];
afterEach(async () => {
  for (const s of opened.splice(0)) await s.close();
  vi.unstubAllEnvs();
});

async function harness() {
  const token = `it-${randomUUID()}`;
  vi.stubEnv('PEAKET_INTERNAL_TOKEN', token);
  const store = new MemoryStatisticsLogStore();
  const svc = await createService({
    name: 'ops-svc',
    module: AppModule.register({ memory: true, statisticsLog: { store, keyVersion: 'v7' } }),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: NOW }),
    logDestination: quiet(),
    adminAuthz: new FakeIdentity(),
  });
  opened.push(svc);
  const post = (headers: Record<string, string>, body: unknown) =>
    svc.http.inject({
      method: 'POST',
      url: '/internal/v1/ops/pseudonymization-log',
      headers: { ...headers, 'content-type': 'application/json' },
      payload: JSON.stringify(body),
    });
  return { token, store, post };
}

const body = (over: Record<string, unknown> = {}) => ({
  eventKey: `close-stat:${randomUUID()}:R2:${randomUUID()}`,
  eventId: randomUUID(),
  stage: 'R2',
  runId: randomUUID(),
  processedAt: new Date(NOW).toISOString(),
  sourceLoadedAt: new Date(NOW - 60_000).toISOString(),
  ...over,
});

describe('OPS-210 통계작성 가명정보 처리 기록', () => {
  test('OPS-210 ③ [ASVS v5.0.0-16.2.1] 내부 토큰·본문 모양을 지나야 하고 같은 eventKey는 한 줄이며 계정·IP·행 값을 담지 않는다', async () => {
    const h = await harness();
    const auth = { 'x-peaket-internal-token': h.token };
    const good = body();
    for (const [label, headers] of [
      ['토큰 없음', {}],
      ['틀린 토큰', { 'x-peaket-internal-token': `${h.token}x` }],
    ] as const) {
      const r = await h.post(headers, good);
      expect(r.statusCode, label).toBe(403);
    }
    for (const [label, bad] of [
      ['모르는 단계', body({ stage: 'R9' })],
      ['회차 UUID 아님', body({ eventId: 'event-1' })],
      ['판 UUID 아님', body({ runId: 'run-1' })],
      ['처리 시각 없음', { ...body(), processedAt: undefined }],
      ['본문 밖 칸', body({ accountId: randomUUID() })],
      ['실버 적재 시각 꼴', body({ sourceLoadedAt: 'yesterday' })],
      ['eventKey 빔', body({ eventKey: '' })],
    ] as const) {
      const r = await h.post(auth, bad);
      expect(r.statusCode, label).toBe(400);
    }
    expect(h.store.rows).toEqual([]);

    const first = await h.post(auth, good);
    expect([first.statusCode, JSON.parse(first.payload)]).toEqual([202, { accepted: true, duplicate: false }]);
    expect(h.store.rows).toHaveLength(1);
    const row = h.store.rows[0]!.row;
    expect(row).toMatchObject({
      eventId: good.eventId,
      purpose: 'STATISTICS',
      keyVersion: 'v7',
      usage: { kind: 'CLOSE_STAGE', stage: 'R2', runId: good.runId, sourceLoadedAtMs: NOW - 60_000 },
    });
    expect(row.destroyDueAtMs).toBe(NOW - 60_000 + STATISTICS_RETENTION_MS);
    expect(row.items).toContain('pid');
    expect(JSON.stringify(row)).not.toContain('accountId');
    expect(JSON.stringify(row)).not.toContain('clientIp');
    expect(Object.keys(row.usage).sort()).toEqual(['kind', 'runId', 'sourceLoadedAtMs', 'stage']);

    const again = await h.post(auth, { ...good, processedAt: new Date(NOW + 1_000).toISOString() });
    expect([again.statusCode, JSON.parse(again.payload)]).toEqual([202, { accepted: true, duplicate: true }]);
    expect(h.store.rows).toHaveLength(1);

    const noSource = body({ sourceLoadedAt: null });
    const r = await h.post(auth, noSource);
    expect(r.statusCode).toBe(202);
    expect(h.store.rows[1]!.row.destroyDueAtMs).toBe(NOW + STATISTICS_RETENTION_MS);
  });
});
