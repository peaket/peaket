// 지난 경보 읽기(GET /v1/ops/alert-records, openapi listOpsAlertRecords, SCR-031 인시던트 리플레이, control-tower §7).
// 진짜: LiveModule 조립과 권한 가드, 처리기, 메모리 경보 기록 저장소(PostgreSQL 저장소의 같은 규칙은 통합 시험 몫이다).
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Module } from '@nestjs/common';
import { createService, fakeClock } from '@peaket/platform';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { MemoryAlertRecordStore } from '../src/modules/alerts/index.js';
import { AuditCheckpointService, MemoryAuditChain, MemoryAuditCheckpointStore } from '../src/modules/audit/index.js';
import { MemoryCommandStore } from '../src/modules/commands/index.js';
import { LiveModule, OpsLiveFeed } from '../src/modules/live/index.js';
import { FakeIdentity, quiet } from './support.js';

const FROM = Date.parse('2026-12-29T00:00:00.000Z');
const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const TO = FROM + 60 * MIN;
const EVENT = randomUUID();
const store = new MemoryAlertRecordStore();
const identity = new FakeIdentity();
let svc: Awaited<ReturnType<typeof createService>>;

@Module({})
class Root {}

/** 시작·끝을 기간의 시작부터 센 분으로 적는다. endMin이 없으면 아직 걸려 있다 */
async function fired(alertId: string, startMin: number, endMin?: number, eventId?: string): Promise<void> {
  const startsAtMs = FROM + startMin * MIN;
  await store.upsertFiring({ alertId, severity: 'SEV1', kind: 'slo', title: `${alertId} 경보`, startsAtMs, receivedAtMs: startsAtMs, ...(eventId ? { eventId } : {}) });
  if (endMin !== undefined) await store.resolve({ alertId, endsAtMs: FROM + endMin * MIN });
}

interface History {
  items: { alertId: string; status: string; startsAt: string; endsAt?: string }[];
  hasMore: boolean;
}
const iso = (ms: number) => new Date(ms).toISOString();
const get = (query: Record<string, string>, role: Parameters<FakeIdentity['ops']>[0] = 'viewer') =>
  svc.http.inject({ method: 'GET', url: `/v1/ops/alert-records?${new URLSearchParams(query).toString()}`, headers: identity.ops(role) });
const period = { from: iso(FROM), to: iso(TO) };
const read = async (query: Record<string, string> = {}) => (await get({ ...period, ...query })).json<History>();
const names = ({ items }: History) => items.map((a) => a.alertId);

beforeAll(async () => {
  svc = await createService({
    name: 'ops-svc-alert-records',
    module: {
      module: Root,
      imports: [
        LiveModule.register(
          new OpsLiveFeed({ commands: new MemoryCommandStore(new MemoryAuditChain()), checkpoints: new AuditCheckpointService(new MemoryAuditCheckpointStore(), new MemoryAuditChain(), () => TO) }),
          { env: { PEAKET_ENV: 'ci' }, retention: false, alertRecords: store },
        ),
      ],
    },
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: TO }),
    logDestination: quiet(),
    adminAuthz: identity,
  });
});
afterAll(async () => {
  await svc.close();
});
beforeEach(() => {
  store.rows.length = 0;
});

test('SCR-031 ⑧-1 기간과 겹쳐 걸려 있던 경보를 시작한 차례로 준다. 경계에서 끝나거나 시작한 것은 빠진다', async () => {
  await fired('inside', 10, 20);
  await fired('before-and-in', -30, 5);
  await fired('still-firing', 30);
  await fired('covers-all', -90, 90);
  await fired('ends-at-from', -10, 0);
  await fired('starts-at-to', 60, 70);
  const history = await read();
  expect(names(history)).toEqual(['covers-all', 'before-and-in', 'inside', 'still-firing']);
  expect(history.hasMore).toBe(false);
});

test('SCR-031 ⑧-2 본문은 경보 목록과 같은 모양이다. 풀린 것은 끝 시각을 싣고, 걸려 있는 것은 싣지 않는다', async () => {
  await fired('resolved', 10, 20, EVENT);
  await fired('firing', 30);
  const res = await get(period);
  expect(res.headers['cache-control']).toBe('no-store');
  expect(res.json()).toEqual({
    items: [
      { alertId: 'resolved', status: 'resolved', startsAt: iso(FROM + 10 * MIN), endsAt: iso(FROM + 20 * MIN), severity: 'SEV1', title: 'resolved 경보', kind: 'slo', sourceKind: 'slo', eventId: EVENT },
      { alertId: 'firing', status: 'firing', startsAt: iso(FROM + 30 * MIN), severity: 'SEV1', title: 'firing 경보', kind: 'slo', sourceKind: 'slo' },
    ],
    hasMore: false,
  });
});

test('SCR-031 ⑧-3 회차를 주면 그 회차의 경보와 회차가 없는 경보를 함께 준다', async () => {
  await fired('mine', 1, 2, EVENT);
  await fired('platform', 3, 4);
  await fired('other', 5, 6, randomUUID());
  expect(names(await read({ eventId: EVENT }))).toEqual(['mine', 'platform']);
  expect(names(await read())).toEqual(['mine', 'platform', 'other']);
});

test('SCR-031 ⑧-4 기간이 거꾸로거나 비었거나 31일을 넘으면 400 invalid-period이고, 꼭 31일은 받는다', async () => {
  for (const [from, to] of [[TO, FROM], [FROM, FROM], [TO - 31 * DAY - 1, TO]] as const) {
    const res = await get({ from: iso(from), to: iso(to) });
    expect(res.statusCode).toBe(400);
    expect(res.json<{ type: string }>().type).toContain('invalid-period');
  }
  expect((await get({ from: iso(TO - 31 * DAY), to: iso(TO) })).statusCode).toBe(200);
  expect((await get({ from: iso(FROM) })).statusCode).toBe(400);
  expect((await get({ from: 'yesterday', to: iso(TO) })).statusCode).toBe(400);
});

test('SCR-031 ⑧-5 500건을 넘으면 앞의 500건만 주고 더 있다고 알린다', async () => {
  for (let i = 0; i < 500; i += 1) await fired(`a-${String(i).padStart(3, '0')}`, i / 10, i / 10 + 1);
  expect((await read()).hasMore).toBe(false);
  await fired('last', 55, 56);
  const history = await read();
  expect(history.items).toHaveLength(500);
  expect(names(history)).not.toContain('last');
  expect(history.hasMore).toBe(true);
});

test('SCR-031 ⑧-6 ASVS-8.2.1 관제 역할 셋만 읽는다. CS는 403이다', async () => {
  for (const role of ['viewer', 'operator', 'commander'] as const) expect((await get(period, role)).statusCode, role).toBe(200);
  for (const role of ['cs_agent', 'cs_lead'] as const) expect((await get(period, role)).statusCode, role).toBe(403);
});
