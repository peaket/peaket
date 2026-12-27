// OPS-275 ⑯ 이상 건 근거 읽기 경로(openapi GET /v1/ops/compliance/access-findings/{findingId}/evidence, ADR-0405 결정 3).
// 실제 ops-svc 조립(AppModule.register, 메모리)의 Fastify 경로를 부른다. 근거는 실제 메모리 저장소에 넣는다. 값은 모두 가짜다.
import 'reflect-metadata';
import { createService, fakeClock } from '@peaket/platform';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryAccessReviewStore } from '../src/modules/access-review/index.js';
import { FakeIdentity } from './support.js';

const FINDING = '0194f065-0000-7000-8000-0000000000f1';
const MANUAL_FINDING = '0194f065-0000-7000-8000-0000000000f2';
const ACCESS_1 = '0194f065-0000-7000-8000-0000000000a1';
const ACCESS_2 = '0194f065-0000-7000-8000-0000000000a2';
const NOW = Date.parse('2026-12-03T03:00:00.000Z');

let svc: Awaited<ReturnType<typeof createService>>;
let identity: FakeIdentity;
let store: MemoryAccessReviewStore;

beforeEach(async () => {
  identity = new FakeIdentity();
  store = new MemoryAccessReviewStore();
  await store.upsertEvidence({
    findingId: FINDING,
    rule: 'OUTSIDE_IP',
    accessCount: 2,
    targetCountTotal: 2,
    firstOccurredAtMs: Date.parse('2026-12-02T17:00:00.000Z'),
    lastOccurredAtMs: Date.parse('2026-12-02T18:00:00.000Z'),
    accessIds: [ACCESS_1, ACCESS_2],
    kstHours: [],
    sourceNetworks: ['198.51.100.0/24'],
    updatedAtMs: NOW,
  });
  svc = await createService({
    name: 'ops-svc',
    module: AppModule.register({ memory: true, accessReview: { evidence: store } }),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: NOW }),
    adminAuthz: identity,
  });
});
afterEach(async () => {
  await svc.close();
});

const get = (headers: Record<string, string>, id: string) => svc.http.inject({ method: 'GET', url: `/v1/ops/compliance/access-findings/${id}/evidence`, headers });

describe('OPS-275 ⑯ 이상 건 근거 읽기', () => {
  test('OPS-275 ⑯ commander는 근거를 계약 모양으로 받고 Cache-Control은 no-store다', async () => {
    const r = await get(identity.ops('commander'), FINDING);
    expect(r.statusCode).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(JSON.parse(r.payload)).toEqual({
      findingId: FINDING,
      rule: 'OUTSIDE_IP',
      accessCount: 2,
      targetCountTotal: 2,
      firstOccurredAt: '2026-12-02T17:00:00.000Z',
      lastOccurredAt: '2026-12-02T18:00:00.000Z',
      accessIds: [ACCESS_1, ACCESS_2],
      kstHours: [],
      sourceNetworks: ['198.51.100.0/24'],
      updatedAt: '2026-12-03T03:00:00.000Z',
    });
  });

  test('OPS-275 ⑯ commander가 아닌 역할은 403이고 근거를 싣지 않는다', async () => {
    for (const role of ['viewer', 'operator', 'cs_agent', 'cs_lead'] as const) {
      const r = await get(identity.ops(role), FINDING);
      expect(r.statusCode, role).toBe(403);
      expect(r.payload).not.toContain('198.51.100.0/24');
    }
  });

  test('OPS-275 ⑯ 근거가 없거나 UUID가 아닌 이상 건은 404다', async () => {
    // 이상 건은 있는데 근거가 없는 것(사람이 올린 건)과 이상 건이 없는 것은 이름이 다르다(ADR-0617)
    store.findingsWithoutEvidence.add(MANUAL_FINDING);
    for (const [id, type] of [[MANUAL_FINDING, 'access-finding-evidence-not-recorded'], ['0194f065-0000-7000-8000-0000000000f9', 'not-found'], ['not-a-uuid', 'not-found']] as const) {
      const r = await get(identity.ops('commander'), id);
      expect([r.statusCode, JSON.parse(r.payload).type], id).toEqual([404, `https://peaket.example/problems/${type}`]);
    }
  });
});
