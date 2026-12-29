// 개인정보 자료 내려받기 기록 읽기(GET /v1/ops/download-records, openapi listOpsDownloadRecords, SCR-031 '명단 다운로드 기록', FR-064).
// 진짜: AuditModule 조립과 권한 가드, 처리기, 메모리 저장소(PostgreSQL 저장소의 같은 규칙은 통합 시험 몫이다).
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Module } from '@nestjs/common';
import { createService, fakeClock } from '@peaket/platform';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import {
  AuditCheckpointService,
  AuditModule,
  MemoryAdminDataAccessStore,
  MemoryAuditChain,
  MemoryAuditCheckpointStore,
  accessLogRetainUntil,
  type AdminDataAccessRow,
} from '../src/modules/audit/index.js';
import { FakeIdentity, quiet } from './support.js';

const NOW = Date.parse('2026-12-29T01:00:00.000Z');
const EVENT = randomUUID();
const SOURCE_IP = '203.0.113.7';
const chain = new MemoryAuditChain();
const store = new MemoryAdminDataAccessStore(chain);
const identity = new FakeIdentity();
let svc: Awaited<ReturnType<typeof createService>>;

@Module({})
class Root {}

/** 끝 두 자리로 차례를 알 수 있는 기록 ID */
const idOf = (n: number) => `0194f065-0000-7000-8000-0000000000${String(n).padStart(2, '0')}`;

const downloaded = (over: Partial<AdminDataAccessRow> = {}): AdminDataAccessRow => ({
  id: randomUUID(),
  adminAccountId: randomUUID(),
  actorRole: 'partner_admin',
  promoterId: randomUUID(),
  action: 'DOWNLOAD',
  targetKind: 'ATTENDEE_LIST',
  eventId: EVENT,
  filter: { marker: 'filter-secret' },
  occurredAtMs: NOW,
  reason: '현장 명단 대조',
  targetCount: 120,
  format: 'CSV',
  sourceIp: SOURCE_IP,
  sourceService: 'core-svc',
  recordedAtMs: NOW,
  retainUntilMs: accessLogRetainUntil(NOW),
  ...over,
});

interface Page {
  items: { recordId: string }[];
  nextCursor: string | null;
}
const get = (query = '', role: Parameters<FakeIdentity['ops']>[0] = 'operator') => svc.http.inject({ method: 'GET', url: `/v1/ops/download-records${query}`, headers: identity.ops(role) });
const idsOf = (page: Page) => page.items.map((r) => r.recordId);

beforeAll(async () => {
  svc = await createService({
    name: 'ops-svc-download-records',
    module: { module: Root, imports: [AuditModule.register(new AuditCheckpointService(new MemoryAuditCheckpointStore(), chain, () => NOW), { downloads: store })] },
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: NOW }),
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

test('SCR-031 ⑦-1 내려받은 기록만 주고, 접속지와 거른 조건은 싣지 않는다', async () => {
  const row = downloaded();
  store.rows.push(row, downloaded({ action: 'LIST', reason: null, format: null }), downloaded({ action: 'VIEW_UNMASKED', targetKind: 'SHIPPING_LIST', eventId: null, reason: null, format: null }));
  const res = await get();
  expect(res.statusCode).toBe(200);
  expect(res.headers['cache-control']).toBe('no-store');
  expect(res.json()).toEqual({
    items: [
      {
        recordId: row.id,
        occurredAt: '2026-12-29T01:00:00.000Z',
        adminAccountId: row.adminAccountId,
        actorRole: 'partner_admin',
        promoterId: row.promoterId,
        targetKind: 'ATTENDEE_LIST',
        eventId: EVENT,
        reason: '현장 명단 대조',
        targetCount: 120,
        format: 'CSV',
      },
    ],
    nextCursor: null,
  });
  expect(res.payload).not.toContain(SOURCE_IP);
  expect(res.payload).not.toContain('filter-secret');
});

test('SCR-031 ⑦-2 최근 것부터 쪽을 나누고, 같은 시각이 쪽 사이에 걸려도 빠지거나 겹치지 않으며, 읽는 사이 새 기록이 들어와도 다음 쪽이 밀리지 않는다', async () => {
  store.rows.push(downloaded({ id: idOf(1), occurredAtMs: NOW - 2_000 }), ...[2, 3, 4].map((n) => downloaded({ id: idOf(n), occurredAtMs: NOW - 1_000 })), downloaded({ id: idOf(5) }));
  const first = (await get('?limit=2')).json<Page>();
  expect(idsOf(first)).toEqual([idOf(5), idOf(4)]);
  store.rows.push(downloaded({ id: idOf(6), occurredAtMs: NOW + 1_000 }));
  const second = (await get(`?limit=2&cursor=${first.nextCursor}`)).json<Page>();
  expect(idsOf(second)).toEqual([idOf(3), idOf(2)]);
  const last = (await get(`?limit=2&cursor=${second.nextCursor}`)).json<Page>();
  expect(idsOf(last)).toEqual([idOf(1)]);
  expect(last.nextCursor).toBeNull();
});

test('SCR-031 ⑦-3 마지막 쪽이 limit을 꼭 채워도 다음 커서를 주지 않는다', async () => {
  store.rows.push(downloaded({ id: idOf(1) }), downloaded({ id: idOf(2) }));
  expect((await get('?limit=2')).json<Page>().nextCursor).toBeNull();
});

test('SCR-031 ⑦-4 회차를 주면 그 회차의 기록만 준다. 회차가 없는 배송 명단은 빠진다', async () => {
  const mine = downloaded();
  store.rows.push(mine, downloaded({ eventId: randomUUID() }), downloaded({ targetKind: 'SHIPPING_LIST', eventId: null }));
  expect(idsOf((await get(`?eventId=${EVENT}`)).json<Page>())).toEqual([mine.id]);
  expect(idsOf((await get()).json<Page>())).toHaveLength(3);
});

test('SCR-031 ⑦-5 ASVS-8.2.1 operator·commander만 읽는다. viewer와 CS는 403이다', async () => {
  for (const role of ['operator', 'commander'] as const) expect((await get('', role)).statusCode, role).toBe(200);
  for (const role of ['viewer', 'cs_agent', 'cs_lead'] as const) expect((await get('', role)).statusCode, role).toBe(403);
});

test('SCR-031 ⑦-6 ASVS-2.2.1 손댄 커서와 범위 밖 limit, 회차 ID가 아닌 값은 400이다', async () => {
  const cursor = (v: unknown) => `?cursor=${Buffer.from(JSON.stringify(v), 'utf8').toString('base64url')}`;
  const bad = ['?cursor=%21%21', cursor([NOW]), cursor([NOW, "' or 1=1 --"]), cursor([-1, idOf(1)]), cursor([8.64e15, idOf(1)]), cursor({ id: idOf(1) }), '?limit=0', '?limit=101', '?limit=x', '?eventId=abc'];
  for (const query of bad) expect((await get(query)).statusCode, query).toBe(400);
});
