// 관제 '명단 다운로드 기록'과 '지난 경보'(SCR-031, ADR-0658)를 실제 PostgreSQL 18과 관제 경로로 본다.
// 같은 시각의 기록이 쪽 경계에 걸려도 빠지거나 겹치지 않는지, 회차 거르기, 기간의 처음과 끝에 걸친 경보와 회차 없는 경보. 권한과 입력 오류는 단위 시험이 본다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createDatabase, createService, type Database, fakeClock } from '@peaket/platform';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { migrateOps } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import { DrizzleAdminDataAccessStore, DrizzleAuditChain } from '../src/modules/audit/index.js';
import { FakeIdentity, quiet } from '../test/support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const NOW = Date.parse('2026-12-31T01:00:00.000Z');
const HOUR = 3_600_000;
const EVENT = randomUUID();
const OTHER_EVENT = randomUUID();
const identity = new FakeIdentity();

let pg: PostgresContainer;
let database: Database;
let svc: Awaited<ReturnType<typeof createService>>;

beforeAll(async () => {
  pg = await startPostgres();
  await migrateOps(pg.url);
  database = createDatabase({ url: pg.url, applicationName: 'ops-svc-download-alert-history-int', max: 6 });
  svc = await createService({ name: 'ops-svc', module: AppModule.register({ database, background: false }), env: { PEAKET_ENV: 'ci' }, clock: fakeClock({ now: NOW }), logDestination: quiet(), adminAuthz: identity });
}, 300_000);

afterAll(async () => {
  await svc?.close();
  await database?.close();
  pg?.stop();
});

const read = async (path: string): Promise<{ items: Record<string, unknown>[]; nextCursor?: string | null; hasMore?: boolean }> => {
  const r = await svc.http.inject({ method: 'GET', url: path, headers: identity.ops('operator') });
  expect(r.statusCode, r.payload).toBe(200);
  return JSON.parse(r.payload);
};

async function accessed(occurredAtMs: number, o: { eventId?: string; action?: 'DOWNLOAD' | 'LIST' } = {}): Promise<string> {
  const id = randomUUID();
  const action = o.action ?? 'DOWNLOAD';
  const recorded = await new DrizzleAdminDataAccessStore(database).record({
    id,
    adminAccountId: randomUUID(),
    actorRole: 'partner_admin',
    promoterId: randomUUID(),
    action,
    targetKind: 'ATTENDEE_LIST',
    eventId: o.eventId ?? EVENT,
    filter: {},
    occurredAtMs,
    reason: action === 'DOWNLOAD' ? '현장 명단 대조' : null,
    targetCount: 10,
    format: action === 'DOWNLOAD' ? 'CSV' : null,
    sourceIp: '203.0.113.7',
    sourceService: 'core-svc',
    recordedAtMs: occurredAtMs,
    retainUntilMs: occurredAtMs + 730 * 24 * HOUR,
  });
  expect(recorded).toBe('recorded');
  return id;
}

test('SCR-031 ADR-0658 같은 시각의 다운로드가 쪽 경계에 걸려도 빠지거나 겹치지 않고, 읽는 사이 새 기록이 생겨도 뒤쪽이 밀리지 않는다', async () => {
  const newest = await accessed(NOW);
  const together = await Promise.all(Array.from({ length: 5 }, () => accessed(NOW - HOUR)));
  const justBefore = await accessed(NOW - HOUR - 1);
  await accessed(NOW - HOUR, { action: 'LIST' });
  const elsewhere = await accessed(NOW - HOUR, { eventId: OTHER_EVENT });

  // 최근 것 먼저, 같은 시각이면 번호가 큰 것 먼저다
  const expected = [newest, ...[...together, elsewhere].sort().toReversed(), justBefore];
  const seen: unknown[] = [];
  let cursor: string | null | undefined;
  do {
    const page = await read(`/v1/ops/download-records?limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
    seen.push(...page.items.map((r) => r.recordId));
    cursor = page.nextCursor;
    if (seen.length === 2) await accessed(NOW + 1);
  } while (cursor);
  expect(seen).toEqual(expected);

  const ofOther = await read(`/v1/ops/download-records?eventId=${OTHER_EVENT.toUpperCase()}`);
  expect(ofOther.items.map((r) => [r.recordId, r.eventId, r.targetCount, r.format])).toEqual([[elsewhere, OTHER_EVENT, 10, 'CSV']]);
  expect(JSON.stringify(ofOther)).not.toContain('203.0.113.7');
  // 마지막 쪽이 꼭 차도 빈 다음 쪽을 만들지 않는다
  expect((await read(`/v1/ops/download-records?eventId=${OTHER_EVENT}&limit=1`)).nextCursor).toBeNull();
});

const FROM = NOW - 10 * HOUR;
const TO = NOW - 5 * HOUR;

async function alerted(alertId: string, startsAtMs: number, endsAtMs: number | null, eventId: string | null = EVENT): Promise<void> {
  await database.pool.query(
    `insert into ops_alert_record (id, alert_id, status, severity, kind, event_id, title, starts_at, ends_at, received_at) values ($1, $2, $3, 'SEV2', 'PLATFORM', $4, $2, $5, $6, $5)`,
    [randomUUID(), alertId, endsAtMs === null ? 'FIRING' : 'RESOLVED', eventId, new Date(startsAtMs), endsAtMs === null ? null : new Date(endsAtMs)],
  );
}

test('SCR-031 ADR-0658 지난 경보는 그 기간에 잠깐이라도 걸려 있던 것을 시작한 차례로 주고, 회차를 고르면 회차 없는 경보도 함께 준다', async () => {
  await alerted('ended-at-start', FROM - HOUR, FROM);
  await alerted('crosses-start', FROM - HOUR, FROM + 1);
  await alerted('still-firing', FROM - 2 * HOUR, null);
  await alerted('inside', FROM + HOUR, FROM + 2 * HOUR);
  await alerted('no-event', FROM + 90 * 60_000, FROM + 2 * HOUR, null);
  await alerted('other-event', FROM + HOUR, FROM + 2 * HOUR, OTHER_EVENT);
  await alerted('crosses-end', TO - 1, TO + HOUR);
  await alerted('started-at-end', TO, TO + HOUR);

  const period = `from=${new Date(FROM).toISOString()}&to=${new Date(TO).toISOString()}`;
  const ofEvent = await read(`/v1/ops/alert-records?${period}&eventId=${EVENT}`);
  expect(ofEvent.items.map((a) => a.alertId)).toEqual(['still-firing', 'crosses-start', 'inside', 'no-event', 'crosses-end']);
  expect(ofEvent.hasMore).toBe(false);
  const all = await read(`/v1/ops/alert-records?${period}`);
  // 같은 때 시작한 경보는 이름 차례다
  expect(all.items.map((a) => a.alertId)).toEqual(['still-firing', 'crosses-start', 'inside', 'other-event', 'no-event', 'crosses-end']);
});

test('SCR-031 ADR-0658 경보가 500건을 넘으면 앞의 500건과 더 있다는 표시를 준다', async () => {
  const at = NOW - 100 * HOUR;
  await database.pool.query(
    `insert into ops_alert_record (id, alert_id, status, severity, kind, title, starts_at, ends_at, received_at)
     select gen_random_uuid(), 'many-' || lpad(n::text, 3, '0'), 'RESOLVED', 'SEV3', 'PLATFORM', 'many', $1::timestamptz, $1::timestamptz + interval '1 minute', $1 from generate_series(0, 500) n`,
    [new Date(at)],
  );
  const page = await read(`/v1/ops/alert-records?from=${new Date(at - 1).toISOString()}&to=${new Date(at + HOUR).toISOString()}`);
  expect([page.items.length, page.items.at(-1)!.alertId, page.hasMore]).toEqual([500, 'many-499', true]);
});
