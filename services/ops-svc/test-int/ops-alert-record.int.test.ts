// OPS-140-S5-D1 경보 기록 표 ops_alert_record의 PostgreSQL 18 통합 시험(F-01-11-s5 계획 §3.3·§3.6·§4.2, 시험 먼저 ADR-0372).
// 정본: docs/data.md ops_alert_record((alert_id, starts_at) 유일, alert_id마다 FIRING 행 하나, 새 starts_at이 오면 앞 행을 RESOLVED로 닫음,
//       넣을 때·status나 folded_under가 바뀔 때만 ops_push_event에 alert 줄), docs/api/asyncapi.yaml OpsAlert(alertId = Alertmanager 지문, sourceKind),
//       docs/frontend.md §3.10(걸린 경보와 풀린 지 60분 [가정] 안의 경보, 500건 [가정]), ADR-0100 결정 2(목록 REST와 흐름 alert 사건의 짝).
// 계획 §3.6: 콘솔 목록 GET /v1/ops/alerts는 ops_alert와 ops_alert_record를 합쳐 기존 차례(걸린 것 먼저·최근 차례)와 limit으로 돌려준다.
// 저장소는 DrizzleAlertRecordStore(db)(DrizzleOpsAlertStore와 같은 생성자 꼴)를 쓴다. 목록은 실제 ops-svc(AppModule)에 묻는다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createDatabase, createService, type Database, type DbTransaction, type TransactionOptions } from '@peaket/platform';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { migrateOps } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import { DrizzleAlertRecordStore, DrizzleOpsAlertStore, RecordOpsAlert } from '../src/modules/alerts/index.js';
import { FakeIdentity, quiet } from '../test/support.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { adminAccountsForCommands } from './reauth.js';

const MIN = 60_000;
/** 정본 값(frontend §3.10) */
const CANON = { resolvedKeepMs: 60 * MIN, max: 500 };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const RUNBOOK = 'https://runbook.ops.test/RB-07';
const DASHBOARD = 'https://grafana.ops.test/d/peaket-onsale';
const EXPLORE = 'https://grafana.ops.test/explore?left=d1';

const identity = new FakeIdentity();
let pgc: PostgresContainer | undefined;
let db: Database;
let admin: pg.Client;
let svc: Awaited<ReturnType<typeof createService>>;
let store: DrizzleAlertRecordStore;
let record: RecordOpsAlert;

beforeAll(async () => {
  pgc = await startPostgres();
  await migrateOps(pgc.url);
  db = createDatabase({ url: pgc.url, applicationName: 'ops-svc-alert-record-it', max: 6 });
  admin = new pg.Client({ connectionString: pgc.url });
  await admin.connect();
  vi.stubEnv('PEAKET_QUEUE_REDIS_URL', '');
  vi.stubEnv('PEAKET_PROMETHEUS_URL', '');
  svc = await createService({
    name: 'ops-svc',
    module: AppModule.register({ database: db, adminAccounts: adminAccountsForCommands, background: false }),
    env: { PEAKET_ENV: 'ci' },
    logDestination: quiet(),
    adminAuthz: identity,
  });
  store = new DrizzleAlertRecordStore(db);
  record = new RecordOpsAlert(new DrizzleOpsAlertStore(db), () => Date.now());
}, 240_000);

afterAll(async () => {
  const bounded = (p: Promise<unknown> | undefined) => Promise.race([Promise.resolve(p), new Promise((r) => setTimeout(r, 15_000).unref())]);
  try {
    await Promise.allSettled([bounded(svc?.close())]);
    await Promise.allSettled([bounded(admin?.end()), bounded(db?.close())]);
  } finally {
    vi.unstubAllEnvs();
    pgc?.stop();
  }
}, 120_000);

/** 실행마다 다른 지문(16진 16자) */
const fp = () => randomUUID().replace(/-/g, '').slice(0, 16);
type Alert = Record<string, unknown> & { alertId: string };
const list = async (query = '') => {
  const r = await svc.http.inject({ method: 'GET', url: `/v1/ops/alerts${query}`, headers: identity.ops('viewer') });
  expect(r.statusCode, r.payload).toBe(200);
  return (JSON.parse(r.payload) as { items: Alert[] }).items;
};
const pushBodies = async (alertId: string) =>
  (await admin.query<{ body: Alert }>(`select body from ops_push_event where kind = 'alert' and body->>'alertId' = $1 order by seq`, [alertId])).rows.map((r) => r.body);
const rows = async (alertId: string) =>
  (
    await admin.query<{ status: string; starts_at: Date; ends_at: Date | null; folded_under: string | null }>(
      'select status, starts_at, ends_at, folded_under from ops_alert_record where alert_id = $1 order by starts_at',
      [alertId],
    )
  ).rows;
const base = (alertId: string, startsAtMs: number) => ({ alertId, severity: 'SEV2' as const, kind: 'flow', title: 'D1 처리량 급감', startsAtMs, receivedAtMs: Date.now() });

/** 조건이 참이 될 때까지 짧게 기다린다(고정 대기가 아니라 조건 대기) */
async function waitFor(pred: () => boolean, what: string, timeoutMs = 5_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!pred()) {
    if (Date.now() > end) throw new Error(`기다리다 시간이 지났다: ${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}

/**
 * FIXCIINT ①·②: 두 upsert 트랜잭션이 모두 첫 문장(UPDATE, 고친 뒤에는 지문 잠금)을 끝낸 뒤에만 다음 문장으로 넘어가게 강제한다(계획 §5).
 * 실제 Database를 감싸 transaction만 가로채고 첫 execute가 끝난 트랜잭션 수를 센다. 둘이 모이면 함께 풀고,
 * 잠금으로 직렬화된 실행에서 둘째가 첫 문장에 못 들어오면 2초 생존 상한 뒤에 푼다.
 */
function racingDatabase(real: Database): { database: Database; firstDone: () => number } {
  let done = 0;
  let release = (): void => {};
  const both = new Promise<void>((r) => {
    release = r;
  });
  const gate = async (): Promise<void> => {
    done += 1;
    if (done >= 2) {
      release();
      return;
    }
    await Promise.race([both, new Promise<void>((r) => setTimeout(r, 2_000))]);
  };
  const gated = (tx: DbTransaction): DbTransaction => {
    let first = true;
    return new Proxy(tx, {
      get(target, prop, receiver) {
        if (prop !== 'execute') return Reflect.get(target, prop, receiver);
        const execute = target.execute.bind(target);
        return async (...args: Parameters<typeof execute>) => {
          const result = await execute(...args);
          if (first) {
            first = false;
            await gate();
          }
          return result;
        };
      },
    });
  };
  return {
    firstDone: () => done,
    database: {
      db: real.db,
      pool: real.pool,
      close: () => real.close(),
      transaction: <T>(fn: (tx: DbTransaction) => Promise<T>, options?: TransactionOptions) => real.transaction((tx) => fn(gated(tx)), options),
    },
  };
}

describe('OPS-140-S5-D1 경보 기록 표(PostgreSQL)', () => {
  test('OPS-140-S5-D1 ① 같은 (지문, startsAt) upsertFiring 둘을 함께 보내면 inserted 참은 정확히 하나이고 행도 하나다', async () => {
    const id = fp();
    const at = Date.now() - 5 * MIN;
    const other = new DrizzleAlertRecordStore(db);
    const results = await Promise.all([store.upsertFiring(base(id, at)), other.upsertFiring(base(id, at))]);
    expect(results.filter((r) => r.inserted)).toHaveLength(1);
    expect(await rows(id)).toHaveLength(1);
    // 다시 보내도 새로 넣지 않는다
    expect(await store.upsertFiring(base(id, at))).toEqual({ inserted: false });
  });

  // FIXCIINT ①·②(계획 §5): 둘 다 첫 문장을 끝낸 뒤 INSERT하게 강제해 부분 유일 색인 경합을 재현한다.
  // ①은 같은 (지문, startsAt) 짝을 열 번 겹쳐 보낸다. 같은 키 경합은 두 스펙큘레이티브 INSERT가 색인 삽입
  // 안에서 겹치는 아주 짧은 창에서만 23505가 나므로(계획 §3.3, CI 48230544891), 한 짝만 보내면 드물게 지나간다.
  test(
    'FIXCIINT ① 같은 (지문, startsAt) upsertFiring 짝을 열 번 겹쳐 보내도 23505 없이 inserted 참 하나·행 하나다',
    async () => {
      for (let round = 1; round <= 10; round += 1) {
        const id = fp();
        const at = Date.now() - 5 * MIN;
        const race = racingDatabase(db);
        const a = new DrizzleAlertRecordStore(race.database);
        const b = new DrizzleAlertRecordStore(race.database);
        const results = await Promise.all([a.upsertFiring(base(id, at)), b.upsertFiring(base(id, at))]);
        expect(race.firstDone(), `${round}번째 짝`).toBe(2);
        expect(results.map((r) => r.inserted).sort(), `${round}번째 짝`).toEqual([false, true]);
        expect(await rows(id), `${round}번째 짝`).toHaveLength(1);
        // 같은 (지문, startsAt)를 다시 보내도 새로 넣지 않는다
        expect(await store.upsertFiring(base(id, at)), `${round}번째 짝`).toEqual({ inserted: false });
      }
    },
    120_000,
  );

  test('FIXCIINT ② 서로 다른 startsAt upsert 둘을 겹치게 보내면 두 행이 생기고 앞 startsAt이 RESOLVED·뒤가 FIRING이다', async () => {
    const id = fp();
    const first = Date.parse('2026-12-08T04:00:00.000Z');
    const second = Date.parse('2026-12-08T04:30:00.000Z');
    const race = racingDatabase(db);
    const racing = new DrizzleAlertRecordStore(race.database);
    // 앞 startsAt 트랜잭션이 잠금(또는 UPDATE)을 끝낸 뒤, 둘 다 열린 채로 뒤 startsAt을 보낸다: 순서를 고정하고 겹침은 유지한다.
    // 대상 없는 `on conflict do nothing`으로 고치면 뒤 INSERT가 부분 유일 색인과 부딪혀 버려져 한 행만 남으므로 이 단언이 그 길을 막는다.
    const earlier = racing.upsertFiring(base(id, first));
    await waitFor(() => race.firstDone() >= 1, '앞 startsAt upsert의 첫 문장');
    const later = racing.upsertFiring(base(id, second));
    expect(await Promise.all([earlier, later])).toEqual([{ inserted: true }, { inserted: true }]);
    const r = await rows(id);
    expect(r.map((x) => ({ status: x.status, startsAt: x.starts_at.toISOString(), endsAt: x.ends_at?.toISOString() ?? null }))).toEqual([
      { status: 'RESOLVED', startsAt: new Date(first).toISOString(), endsAt: new Date(second).toISOString() },
      { status: 'FIRING', startsAt: new Date(second).toISOString(), endsAt: null },
    ]);
  });

  test('OPS-140-S5-D1 ② 지문마다 FIRING 행은 하나다: 새 startsAt이 앞 행을 그 startsAt으로 닫고, FIRING 둘을 직접 넣으면 유일 색인이 막는다', async () => {
    const id = fp();
    const first = Date.parse('2026-12-08T04:00:00.000Z');
    const second = Date.parse('2026-12-08T04:30:00.000Z');
    expect(await store.upsertFiring(base(id, first))).toEqual({ inserted: true });
    expect(await store.upsertFiring(base(id, second))).toEqual({ inserted: true });
    const r = await rows(id);
    expect(r.map((x) => ({ status: x.status, startsAt: x.starts_at.toISOString(), endsAt: x.ends_at?.toISOString() ?? null }))).toEqual([
      { status: 'RESOLVED', startsAt: new Date(first).toISOString(), endsAt: new Date(second).toISOString() },
      { status: 'FIRING', startsAt: new Date(second).toISOString(), endsAt: null },
    ]);
    // 부분 유일 색인(alert_id마다 FIRING 하나)
    await expect(
      admin.query(
        `insert into ops_alert_record (id, alert_id, status, severity, kind, title, starts_at, received_at) values (gen_random_uuid(), $1, 'FIRING', 'SEV2', 'flow', 'd1', $2, now())`,
        [id, new Date(second + MIN)],
      ),
    ).rejects.toMatchObject({ code: '23505' });
    // 상태·심각도 검사
    await expect(
      admin.query(`insert into ops_alert_record (id, alert_id, status, severity, kind, title, starts_at, received_at) values (gen_random_uuid(), $1, 'OPEN', 'SEV2', 'flow', 'd1', now(), now())`, [fp()]),
    ).rejects.toMatchObject({ code: '23514' });
    await expect(
      admin.query(`insert into ops_alert_record (id, alert_id, status, severity, kind, title, starts_at, received_at) values (gen_random_uuid(), $1, 'FIRING', 'SEV4', 'flow', 'd1', now(), now())`, [fp()]),
    ).rejects.toMatchObject({ code: '23514' });
  });

  test('OPS-140-S5-D1 ③ 넣기·접기 바꿈·풀기마다 ops_push_event alert 줄이 하나씩이고, 접기 값이 같은 setFold·다른 칸만 바뀐 갱신에는 0이다', async () => {
    const id = fp();
    const parent = fp();
    const at = Date.now() - 3 * MIN;
    await store.upsertFiring(base(id, at));
    expect(await pushBodies(id)).toHaveLength(1);
    expect(await store.setFold({ alertId: id, foldedUnder: parent })).toBe(true);
    expect(await pushBodies(id)).toHaveLength(2);
    expect(await store.setFold({ alertId: id, foldedUnder: parent })).toBe(false);
    expect(await pushBodies(id)).toHaveLength(2);
    // 이미 있는 (지문, startsAt)를 다시 받아도 줄이 늘지 않는다
    expect(await store.upsertFiring(base(id, at))).toEqual({ inserted: false });
    expect(await pushBodies(id)).toHaveLength(2);
    // status·folded_under 밖의 칸만 바뀐 갱신
    await admin.query(`update ops_alert_record set title = 'd1 다른 제목' where alert_id = $1`, [id]);
    expect(await pushBodies(id)).toHaveLength(2);
    expect(await store.setFold({ alertId: id, foldedUnder: null })).toBe(true);
    expect(await pushBodies(id)).toHaveLength(3);
    expect(await store.resolve({ alertId: id, endsAtMs: Date.now() })).toBe(true);
    const bodies = await pushBodies(id);
    expect(bodies).toHaveLength(4);
    expect(bodies.map((b) => [b.status, b.foldedUnder ?? null])).toEqual([
      ['firing', null],
      ['firing', parent],
      ['firing', null],
      ['resolved', null],
    ]);
    // 없던 행 풀기·접기는 false
    expect(await store.resolve({ alertId: fp(), endsAtMs: Date.now() })).toBe(false);
    expect(await store.setFold({ alertId: fp(), foldedUnder: parent })).toBe(false);
  });

  test('OPS-140-S5-D1 ④ 알림 줄 본문과 GET /v1/ops/alerts 본문이 같은 경보에서 같은 칸·같은 값이다(alertId = 지문, 계약 밖 종류는 hygiene·sourceKind)', async () => {
    const E = randomUUID();
    const id = fp();
    const parent = fp();
    const odd = fp();
    const startsAtMs = Date.parse('2026-12-08T04:58:30.250Z');
    await store.upsertFiring({
      alertId: id,
      severity: 'SEV1',
      kind: 'slo',
      title: 'D1 결제 접수 에러 버짓',
      startsAtMs,
      eventId: E,
      journey: 'payment_accept',
      dependency: 'toss',
      runbookUrl: RUNBOOK,
      dashboardUrl: DASHBOARD,
      exploreUrl: EXPLORE,
      receivedAtMs: Date.now(),
    });
    await store.setFold({ alertId: id, foldedUnder: parent });
    await store.upsertFiring({ alertId: odd, severity: 'SEV3', kind: 'maintenance', title: 'D1 정비', startsAtMs, receivedAtMs: Date.now() });

    const want = {
      alertId: id,
      status: 'firing',
      startsAt: '2026-12-08T04:58:30.250Z',
      severity: 'SEV1',
      title: 'D1 결제 접수 에러 버짓',
      kind: 'slo',
      sourceKind: 'slo',
      eventId: E,
      journey: 'payment_accept',
      dependency: 'toss',
      foldedUnder: parent,
      runbookUrl: RUNBOOK,
      dashboardUrl: DASHBOARD,
      exploreUrl: EXPLORE,
    };
    const pushed = (await pushBodies(id)).at(-1);
    expect(pushed).toEqual(want);
    const listed = new Map((await list()).map((a) => [a.alertId, a]));
    expect(listed.get(id)).toEqual(want);
    expect(listed.get(odd)).toEqual({ alertId: odd, status: 'firing', startsAt: '2026-12-08T04:58:30.250Z', severity: 'SEV3', title: 'D1 정비', kind: 'hygiene', sourceKind: 'maintenance' });
    expect(listed.get(odd)).toEqual((await pushBodies(odd)).at(-1));
  });

  test('OPS-140-S5-D1 ⑤ 목록이 ops_alert 행과 기록 행을 합쳐 걸린 것 먼저·최근 차례이고, 풀린 지 60분 넘은 기록 행은 빼며, 기존 ops_alert 본문은 그대로다', async () => {
    const E = randomUUID();
    const now = Date.now();
    const recFiring = fp();
    const recResolved = fp();
    const recStale = fp();
    await store.upsertFiring({ ...base(recFiring, now - 30 * MIN), eventId: E });
    await store.upsertFiring({ ...base(recResolved, now - 40 * MIN), eventId: E });
    await store.resolve({ alertId: recResolved, endsAtMs: now - 5 * MIN });
    await store.upsertFiring({ ...base(recStale, now - 120 * MIN), eventId: E });
    await store.resolve({ alertId: recStale, endsAtMs: now - CANON.resolvedKeepMs - MIN });
    const opsFiring = await record.handle({ eventKey: E, kind: 'slo', severity: 'SEV2', source: 's5-d1', reason: 'ops 걸림', createdAt: new Date(now - 10 * MIN).toISOString() });
    await record.handle({ eventKey: E, kind: 'cause', severity: 'SEV2', source: 's5-d1', reason: 'ops 풀림', createdAt: new Date(now - 50 * MIN).toISOString() });
    await record.resolve({ eventKey: E, kind: 'cause', reason: 'ok', resolvedAt: new Date(now - 20 * MIN).toISOString() });

    const items = await list(`?eventId=${E}`);
    const opsResolved = items.find((a) => a.title === 'ops 풀림');
    expect(opsResolved?.alertId).toMatch(UUID);
    expect(items.map((a) => a.alertId)).toEqual([opsFiring.alertId, recFiring, recResolved, opsResolved!.alertId]);
    // 기존 ops_alert 본문은 그대로(alertId는 UUID, eventId·sourceKind)
    expect(items[0]).toMatchObject({ alertId: opsFiring.alertId, status: 'firing', severity: 'SEV2', title: 'ops 걸림', kind: 'slo', sourceKind: 'slo', eventId: E });
    expect(items[0]!.alertId).toMatch(UUID);
    expect(items[2]).toMatchObject({ alertId: recResolved, status: 'resolved', endsAt: new Date(now - 5 * MIN).toISOString(), eventId: E });
  });

  test('OPS-140-S5-D1 ⑤-2 두 표를 합쳐 500건을 넘으면 걸린 경보는 모두 남기고 풀린 경보 가운데 오래된 것부터 뺀다', async () => {
    await admin.query('delete from ops_alert');
    await admin.query('delete from ops_alert_record');
    const firing = await admin.query<{ alert_id: string }>(
      `insert into ops_alert_record (id, alert_id, status, severity, kind, title, starts_at, received_at)
       select gen_random_uuid(), 'f5d1f0000000000' || to_hex(g), 'FIRING', 'SEV2', 'flow', '걸림 ' || g, now() - interval '3 hours', now() from generate_series(1, 3) g returning alert_id`,
    );
    // 풀린 600건: 홀수 g는 기록 행, 짝수 g는 ops_alert 행. g초 전에 풀림(g가 클수록 오래됨), 모두 60분 안
    // 지문은 g마다 다르다: 'e' + 15자리 0 채움. 옛 lpad(to_hex(g), 16, 'e')는 g=1과 g=225('e1')를 같은 'eeeeeeeeeeeeeee1'로 만들었다
    const recResolved = await admin.query<{ alert_id: string; g: number }>(
      `insert into ops_alert_record (id, alert_id, status, severity, kind, title, starts_at, ends_at, received_at)
       select gen_random_uuid(), 'e' || lpad(to_hex(g), 15, '0'), 'RESOLVED', 'SEV3', 'flow', '풀림 ' || g, now() - interval '2 hours', now() - make_interval(secs => g), now()
       from generate_series(1, 600) g where g % 2 = 1 returning alert_id, (regexp_replace(title, '^풀림 ', ''))::int as g`,
    );
    const opsResolved = await admin.query<{ id: string; g: number }>(
      `insert into ops_alert (id, event_key, kind, severity, source, reason, created_at, resolved_at, resolved_reason)
       select gen_random_uuid(), 's5-d1-cap-' || g, 'slo', 'SEV3', 's5-d1', '풀림 ' || g, now() - interval '2 hours', now() - make_interval(secs => g), 'ok'
       from generate_series(1, 600) g where g % 2 = 0 returning id, (regexp_replace(event_key, '^s5-d1-cap-', ''))::int as g`,
    );
    const items = await list();
    expect(items).toHaveLength(CANON.max);
    const ids = new Set(items.map((a) => a.alertId));
    expect(firing.rows.filter((r) => !ids.has(r.alert_id))).toEqual([]);
    const keep = CANON.max - firing.rows.length;
    const newest = [...recResolved.rows.map((r) => ({ id: r.alert_id, g: r.g })), ...opsResolved.rows.map((r) => ({ id: r.id, g: r.g }))].sort((x, y) => x.g - y.g);
    expect(newest.slice(0, keep).filter((r) => !ids.has(r.id))).toEqual([]);
    expect(newest.slice(keep).filter((r) => ids.has(r.id))).toEqual([]);
  });

  // CIFIXF5 ④ F-01-11-s5 0063의 합친 트리거가 PostgreSQL 18에서 만들어지지 않던 결함(docs/review/plans/FIX-f0111s5-ci-2026-12-09.md §3.2·§4.1).
  // beforeAll의 migrateOps가 0063을 끝까지 적용한 실제 PostgreSQL 18에서 트리거 정의를 읽는다. INSERT에는 WHEN·TG_OP·OLD가 없어야 하고,
  // UPDATE OF status, folded_under 트리거는 OLD와 NEW를 견주는 WHEN을 갖는다. 옛 합친 이름은 없어야 한다.
  test('CIFIXF5 ④ 0063의 알림 트리거는 INSERT·UPDATE OF 둘로 나뉘고 옛 합친 이름·TG_OP·INSERT의 OLD가 없다(PostgreSQL 18)', async () => {
    const defs = (
      await admin.query<{ tgname: string; def: string }>(
        `select tgname, pg_get_triggerdef(oid) as def
           from pg_trigger
          where tgrelid = 'ops_alert_record'::regclass and not tgisinternal
          order by tgname`,
      )
    ).rows;
    expect(defs.map((r) => r.tgname).sort()).toEqual(['ops_alert_record_push_event_insert', 'ops_alert_record_push_event_update']);
    const insert = defs.find((r) => r.tgname === 'ops_alert_record_push_event_insert')!.def;
    const update = defs.find((r) => r.tgname === 'ops_alert_record_push_event_update')!.def;
    // INSERT: WHEN 없이 늘 알림 줄을 남긴다. TG_OP는 트리거 함수 안의 변수라 CREATE TRIGGER의 WHEN 식에 쓸 수 없고, INSERT에는 OLD가 없다
    expect(insert).toMatch(/\bAFTER INSERT ON\b/i);
    expect(insert).not.toMatch(/\bWHEN\b/i);
    expect(insert).not.toMatch(/\bTG_OP\b/i);
    expect(insert).not.toMatch(/\bOLD\./i);
    // UPDATE OF status, folded_under: 그 두 칸이 바뀔 때만 WHEN이 참이다
    expect(update).toMatch(/\bAFTER UPDATE OF status, folded_under ON\b/i);
    expect(update).toMatch(/\bOLD\.status\b/i);
    expect(update).toMatch(/\bOLD\.folded_under\b/i);
    expect(update).not.toMatch(/\bTG_OP\b/i);
    // 옛 합친 트리거 이름은 남아 있지 않다(DROP IF EXISTS)
    expect(defs.map((r) => r.tgname)).not.toContain('ops_alert_record_push_event');
  });
});
