// F011C ⑤ 월간 경보 위생 읽기 전용 내부 경로의 실제 PostgreSQL·실제 컨트롤러 시험(F-01-11-close 계획 §3.2·§4).
// 정본: docs/observability.md §5 454행(KST 달, 항목 넷, 조치 없이 닫힌 경보는 발생 뒤 24시간 안의 인시던트·명령·이슈),
//       docs/features/control-tower.md §8(클러스터 안 내부 경로, CronJob alert-hygiene-report의 서비스 계정만).
// 계획 §3.2: GET /internal/v1/ops-alerts/hygiene?month=YYYY-MM, Authorization: Bearer <PEAKET_ALERT_HYGIENE_TOKEN>.
//   틀리면 401·기록 없음. month가 틀리면 400. GET만 있고 쓰기는 0이다.
// Docker가 필요하다. 잠금 lane-obs-F-01-11-close 안에서 돌린다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createDatabase, createService, fakeClock, type Database } from '@peaket/platform';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { migrateOps } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import { FakeIdentity, quiet } from '../test/support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const TOKEN = `hygiene-${randomUUID()}`;
const NOW = Date.parse('2026-12-10T03:00:00.000Z');
const PATH = '/internal/v1/ops-alerts/hygiene?month=2026-11';

let pgc: PostgresContainer | undefined;
let db: Database;
let admin: pg.Client;
let svc: Awaited<ReturnType<typeof createService>>;

beforeAll(async () => {
  pgc = await startPostgres();
  await migrateOps(pgc.url);
  db = createDatabase({ url: pgc.url, applicationName: 'ops-svc-alert-hygiene-it', max: 6 });
  admin = new pg.Client({ connectionString: pgc.url });
  await admin.connect();
  vi.stubEnv('PEAKET_ALERT_HYGIENE_TOKEN', TOKEN);
  vi.stubEnv('PEAKET_QUEUE_REDIS_URL', '');
  vi.stubEnv('PEAKET_PROMETHEUS_URL', '');
  svc = await createService({
    name: 'ops-svc',
    module: AppModule.register({ database: db, background: false }),
    env: { PEAKET_ENV: 'ci', PEAKET_ALERT_HYGIENE_TOKEN: TOKEN },
    clock: fakeClock({ now: NOW }),
    logDestination: quiet(),
    adminAuthz: new FakeIdentity(),
  });
}, 240_000);

afterAll(async () => {
  await svc?.close().catch(() => undefined);
  await admin?.end().catch(() => undefined);
  await db?.close().catch(() => undefined);
  vi.unstubAllEnvs();
  pgc?.stop();
}, 120_000);

beforeEach(async () => {
  await admin.query('delete from ops_alert_record');
  await admin.query('delete from ops_command');
  await admin.query('delete from security_incident');
});

async function insertAlert(o: {
  alertId: string;
  status?: 'FIRING' | 'RESOLVED';
  severity: 'SEV1' | 'SEV2' | 'SEV3';
  kind: string;
  title?: string;
  eventId?: string;
  startsAt: string;
  endsAt?: string;
}): Promise<void> {
  await admin.query(
    `insert into ops_alert_record (id, alert_id, status, severity, kind, event_id, title, starts_at, ends_at, received_at)
     values (gen_random_uuid(), $1, $2, $3, $4, $5::uuid, $6, $7::timestamptz, $8::timestamptz, now())`,
    [o.alertId, o.status ?? 'RESOLVED', o.severity, o.kind, o.eventId ?? null, o.title ?? `${o.alertId} 경보`, o.startsAt, o.endsAt ?? null],
  );
}

async function insertCommand(eventId: string | null, at: string): Promise<void> {
  await admin.query(
    `insert into ops_command (id, type, state, reason, params, requested_by, requested_role, event_id, created_at, updated_at)
     values (gen_random_uuid(), 'ADMISSION_TARGET', 'ACKED', '시험 명령', '{}'::jsonb, 'tester', 'operator', $1::uuid, $2::timestamptz, $2::timestamptz)`,
    [eventId, at],
  );
}

async function insertIncident(awareAt: string): Promise<void> {
  await admin.query(
    `insert into security_incident (id, created_by, idempotency_key, request_hash, kind, aware_at, sensitive_or_unique, external_access, duties, created_at, updated_at)
     values (gen_random_uuid(), 'tester', gen_random_uuid(), 'hash', 'INTRUSION', $1::timestamptz, false, false, '["KISA_REPORT_24H"]'::jsonb, now(), now())`,
    [awareAt],
  );
}

const get = (path = PATH, headers: Record<string, string> = { authorization: `Bearer ${TOKEN}` }) => svc.http.inject({ method: 'GET', url: path, headers });
const counts = async () =>
  (
    await admin.query<{ a: number; c: number; i: number }>(
      'select (select count(*)::int from ops_alert_record) as a, (select count(*)::int from ops_command) as c, (select count(*)::int from security_incident) as i',
    )
  ).rows[0]!;

/** 2026-11 KST 달의 자료. A는 명령으로 조치, C는 24시간 경계·그 전 명령뿐이라 미조치, D는 FIRING, E는 보안 사고로 조치. */
async function seed(): Promise<{ E3: string }> {
  const E1 = randomUUID();
  const E2 = randomUUID();
  const E3 = randomUUID();
  await insertAlert({ alertId: 'a-command', severity: 'SEV1', kind: 'flow', eventId: E1, startsAt: '2026-11-01T00:00:00+09:00', endsAt: '2026-11-01T00:30:00+09:00' });
  await insertAlert({ alertId: 'b-out-before', severity: 'SEV2', kind: 'flow', eventId: E2, startsAt: '2026-10-31T23:59:59.999+09:00', endsAt: '2026-11-01T00:10:00+09:00' });
  await insertAlert({ alertId: 'c-unactioned', severity: 'SEV2', kind: 'cause', eventId: E3, title: '결제 실패 user@example.com', startsAt: '2026-11-15T10:00:00+09:00', endsAt: '2026-11-15T11:00:00+09:00' });
  // FIRING은 등급·종류별 수에는 들어가지만 '조치 없이 닫힌' 목록(unactioned)에는 들어가지 않는다(④-4와 같은 규칙)
  await insertAlert({ alertId: 'd-firing', status: 'FIRING', severity: 'SEV3', kind: 'hygiene', eventId: E2, startsAt: '2026-11-20T10:00:00+09:00' });
  await insertAlert({ alertId: 'e-security', severity: 'SEV1', kind: 'security', startsAt: '2026-11-30T23:59:59.999+09:00', endsAt: '2026-12-01T00:30:00+09:00' });
  await insertAlert({ alertId: 'f-out-after', severity: 'SEV2', kind: 'flow', startsAt: '2026-12-01T00:00:00+09:00', endsAt: '2026-12-01T00:30:00+09:00' });
  // A: 발생 + 24시간 − 1ms(조치), C: 정확히 +24시간과 그 전 1ms(둘 다 창 밖)
  await insertCommand(E1, '2026-11-01T23:59:59.999+09:00');
  await insertCommand(E3, '2026-11-16T10:00:00+09:00');
  await insertCommand(E3, '2026-11-15T09:59:59.999+09:00');
  // E: 보안 사고 인지가 발생 + 1시간
  await insertIncident('2026-12-01T00:59:59.999+09:00');
  return { E3 };
}

describe('F011C ⑤ 경보 위생 내부 경로(PostgreSQL)', () => {
  test('F011C ⑤-1 month=2026-11이 KST 달의 등급·종류별 수·온세일당·주당 SEV1·조치 없이 닫힌 경보를 정확한 JSON으로 돌려준다', async () => {
    const { E3 } = await seed();
    const before = await counts();
    const r = await get();
    expect(r.statusCode, r.payload).toBe(200);
    // d-firing은 FIRING이라 등급·종류별 수(total 4, SEV3 1, hygiene 1)에는 들어가고 unactioned에는 들어가지 않는다
    expect(JSON.parse(r.payload)).toEqual({
      month: '2026-11',
      from: '2026-10-31T15:00:00.000Z',
      to: '2026-11-30T15:00:00.000Z',
      severity: { SEV1: 2, SEV2: 1, SEV3: 1 },
      kind: { flow: 1, cause: 1, hygiene: 1, security: 1 },
      total: 4,
      // 회차: A(E1)·D(E2)·C(E3). 4 ÷ 3 = 1.333… → 소수 첫째 자리 1.3
      onsales: 3,
      alertsPerOnsale: 1.3,
      // 2 ÷ (30/7) = 0.4666… → 0.5
      sev1PerWeek: 0.5,
      unactioned: [
        {
          alertId: 'c-unactioned',
          severity: 'SEV2',
          kind: 'cause',
          title: '결제 실패 [REDACTED]',
          eventId: E3,
          startsAt: '2026-11-15T01:00:00.000Z',
        },
      ],
    });
    // 읽기 전용: 세 표 모두 그대로다
    expect(await counts()).toEqual(before);
  });

  test('F011C ⑤-2 토큰이 없거나 틀리면 401이고 기록은 그대로다', async () => {
    await seed();
    const before = await counts();
    for (const r of [await get(PATH, {}), await get(PATH, { authorization: 'Bearer wrong' }), await get(PATH, { authorization: TOKEN })]) {
      expect(r.statusCode, r.payload).toBe(401);
    }
    expect(await counts()).toEqual(before);
  });

  test('F011C ⑤-3 month=2026-13은 400이고 GET만 있다(쓰기 요청은 2xx가 아니다)', async () => {
    await seed();
    expect((await get('/internal/v1/ops-alerts/hygiene?month=2026-13')).statusCode).toBe(400);
    const post = await svc.http.inject({
      method: 'POST',
      url: '/internal/v1/ops-alerts/hygiene?month=2026-11',
      headers: { authorization: `Bearer ${TOKEN}` },
      payload: {},
    });
    expect([404, 405]).toContain(post.statusCode);
  });
});
