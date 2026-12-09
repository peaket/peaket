// OPS-140-S5-E1과 C-T55 ①~⑤ ops-svc 몫: 실제 Alertmanager(저장소 설정 그대로) → ops-svc 경보 웹훅·목록 동기화 → 경보 기록·콘솔 목록(F-01-11-s5 계획 §4.2).
// 정본: docs/observability.md §5 '경보 묶기와 억제'(437행: 억제된 경보는 ops-svc가 목록 API로 읽어 그 SEV1 아래 접는다)·'콘솔이 경보를 받는 길'(받는 곳 ops-svc,
//       심각도 sev1~sev3만·경보 하나씩·이어 감, 억제 경보는 어느 받는 곳에도 가지 않는다), docs/features/control-tower.md §8(254행)·C-T55(549행: 링크 ①~⑤,
//       ops-svc에서 경보 주소로 나간 연결 0, runbookUrl이 빈 경보는 ops_alert_runbook_missing_total), ADR-0447 결정 3(Bearer 토큰, 틀리면 401).
// 무대: PostgreSQL 18(마이그레이션 그대로) + 실제 ops-svc(목록 REST) + 시험이 연 ops-svc 경보 웹훅 리스너·동기화(DrizzleAlertRecordStore) + Docker Alertmanager.
// Alertmanager의 ops-svc-webhook-url은 그 리스너를, 나머지 받는 곳은 시험 안 가짜 수신기를 가리킨다. 동기화는 시험이 tick()을 불러 한 틱씩 돈다(주기는 단위 시험 Y2).
// 런북 없음·동기화 실패 지표는 진짜 어댑터 PromAlertSignals를 서비스 레지스트리에 붙여 긁기 글에서 읽는다(리뷰 FR-1).
// 이름·라벨 없음·시작 0과 main.ts 조립은 단위 시험 Y3 ②·④가 본다.
// 리스너는 컨테이너에서 host.docker.internal로 닿아야 하므로, 구현은 Linux(CI)에서 다리 주소로 오는 연결을 받는 주소(0.0.0.0)에 묶어야 한다.
// 기다림은 조건이 참이 될 때까지 다시 보는 것이다(고정 대기 없음).
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Writable } from 'node:stream';
import { createDatabase, createPlatformLogger, createService, systemClock, type Database } from '@peaket/platform';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { migrateOps } from '../scripts/migrate.mjs';
import { AppModule } from '../src/app.module.js';
import {
  ALERT_WEBHOOK_PATH,
  AlertmanagerSync,
  DrizzleAlertRecordStore,
  HttpAlertmanagerSource,
  PromAlertSignals,
  ReceiveAlertmanagerWebhook,
  startAlertWebhookListener,
  type AlertLinkPolicy,
} from '../src/modules/alerts/index.js';
import { FakeIdentity, quiet } from '../test/support.js';
import {
  alertNamed,
  amMetricSum,
  CONTAINER_HOST,
  closeReceivers,
  listAlerts,
  pushAlerts,
  secretsFor,
  startAlertmanager,
  startOtherReceivers,
  until,
  type Alertmanager,
  type OtherReceivers,
} from './alertmanager.js';
import { type PostgresContainer, startPostgres } from './postgres.js';
import { adminAccountsForCommands } from './reauth.js';

const T = 300_000;
const WAIT = 150_000;
const TOKEN = 's5-e1-webhook-token-5a3c8e1f9b7d2046';
const WRONG_TOKEN = 's5-e1-wrong-token-e8b4d2a6c0f13957';
const HOSTS: ReadonlySet<string> = new Set(['runbook.ops.test', 'grafana.ops.test']);
const LINKS: AlertLinkPolicy = { hosts: HOSTS };
const RUNBOOK = 'https://runbook.ops.test/RB-07';
const DASHBOARD = 'https://grafana.ops.test/d/peaket-onsale';

const identity = new FakeIdentity();
let pgc: PostgresContainer | undefined;
let db: Database;
let admin: pg.Client;
let svc: Awaited<ReturnType<typeof createService>>;
let store: DrizzleAlertRecordStore;
let rcv: OtherReceivers | undefined;
let am: Alertmanager | undefined;
let listener: { port: number; close(): Promise<void> } | undefined;
let sync: AlertmanagerSync;
let linkServer: Server | undefined;
let linkBase = '';
let linkConnections = 0;
let logText = '';
let signals: PromAlertSignals;

beforeAll(async () => {
  pgc = await startPostgres();
  await migrateOps(pgc.url);
  db = createDatabase({ url: pgc.url, applicationName: 'ops-svc-am-flow-it', max: 6 });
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
  // 리뷰 FR-1: 시험 대역이 아니라 진짜 지표 어댑터를 서비스 레지스트리에 붙여, 긁기 글의 값으로 센다
  signals = new PromAlertSignals();
  signals.register(svc.metrics.registry);
  // C-T55: 경보 주소로 쓰는 시험 링크 서버(ops-svc가 부르면 연결이 센다)
  linkServer = createServer((_req, res) => res.end('ok'));
  linkServer.on('connection', () => linkConnections++);
  await new Promise<void>((r) => linkServer!.listen(0, '127.0.0.1', r));
  linkBase = `http://127.0.0.1:${(linkServer.address() as AddressInfo).port}`;

  const logger = createPlatformLogger({
    service: 'ops-svc',
    env: 'ci',
    version: 'test',
    clock: systemClock,
    level: 'info',
    destination: new Writable({
      write(chunk, _e, cb) {
        logText += String(chunk);
        cb();
      },
    }),
  });
  const receive = new ReceiveAlertmanagerWebhook({ store, links: LINKS, runbookMissing: signals.runbookMissing, now: () => Date.now() });
  const opened = await startAlertWebhookListener({ port: 0, token: TOKEN, tokenRequired: true, receive, logger });
  listener = opened;
  rcv = await startOtherReceivers();
  am = await startAlertmanager({ secrets: secretsFor(rcv, { url: `http://${CONTAINER_HOST}:${opened.port}${ALERT_WEBHOOK_PATH}`, token: TOKEN }) });
  sync = new AlertmanagerSync({ source: new HttpAlertmanagerSource({ baseUrl: am.url }), store, links: LINKS, runbookMissing: signals.runbookMissing, syncFailures: signals.syncFailures, now: () => Date.now() });
}, 300_000);

afterAll(async () => {
  const bounded = (p: Promise<unknown> | undefined) => Promise.race([Promise.resolve(p), new Promise((r) => setTimeout(r, 15_000).unref())]);
  try {
    am?.stop();
    await Promise.allSettled([bounded(listener?.close()), bounded(closeReceivers(rcv)), bounded(new Promise<void>((r) => (linkServer ? linkServer.close(() => r()) : r())))]);
    await Promise.allSettled([bounded(svc?.close())]);
    await Promise.allSettled([bounded(admin?.end()), bounded(db?.close())]);
  } finally {
    vi.unstubAllEnvs();
    pgc?.stop();
  }
}, 120_000);

interface Row {
  alert_id: string;
  status: string;
  folded_under: string | null;
}
const rowsOf = async (ids: string[]) =>
  (await admin.query<Row>('select alert_id, status, folded_under from ops_alert_record where alert_id = any($1) order by starts_at', [ids])).rows;
const latest = async (id: string) => (await rowsOf([id])).at(-1);
const listBody = async () => {
  const r = await svc.http.inject({ method: 'GET', url: '/v1/ops/alerts', headers: identity.ops('viewer') });
  expect(r.statusCode, r.payload).toBe(200);
  return { raw: r.payload, items: (JSON.parse(r.payload) as { items: (Record<string, unknown> & { alertId: string })[] }).items };
};
/** 서비스 레지스트리 긁기 글에서 라벨 없는 카운터 값 하나를 읽는다(시계열이 없으면 실패: 이름이 틀린 구현을 잡는다) */
const counterValue = async (name: string): Promise<number> => {
  const line = (await svc.metrics.registry.metrics()).split('\n').find((l) => l.startsWith(`${name} `));
  expect(line, `${name} 시계열`).toBeDefined();
  return Number(line!.slice(name.length + 1));
};

describe('OPS-140-S5-E1 Alertmanager → ops-svc 받는 길', () => {
  test(
    'OPS-140-S5-E1 ①~④ 웹훅으로 SEV1·hold SEV2·SEV3이 기록되고, 눌린 같은 여정 SEV2는 동기화가 SEV1 아래로 접으며, SEV1을 풀면 접기가 지워진다',
    async () => {
      const run = randomUUID().slice(0, 8);
      const E = randomUUID();
      const missingBefore = await counterValue('ops_alert_runbook_missing_total');
      const n = (s: string) => `OpsFiveE1${s}${run}`;
      const DESCRIPTION_MARK = `s5-e1-description-${run}`;
      const ACCOUNT_ID = `acct-e1-${run}`;
      // 시작을 60초 전으로 둔다: ④에서 같은 경보를 now − 1초로 풀어도 endsAt이 항상 startsAt 뒤다(FIXCIINT ④)
      const sev1 = {
        labels: { alertname: n('Budget'), severity: 'sev1', kind: 'slo', event_id: E, journey: 'payment_accept' },
        annotations: { summary: 'E1 결제 접수 에러 버짓', runbook_url: RUNBOOK, dashboard_url: DASHBOARD },
        startsAt: new Date(Date.now() - 60_000).toISOString(),
      };
      const sameJourney = {
        labels: { alertname: n('PayFlow'), severity: 'sev2', kind: 'flow', event_id: E, journey: 'payment_accept', account_id: ACCOUNT_ID },
        annotations: { summary: 'E1 결제 접수 처리량 급감', description: DESCRIPTION_MARK, runbook_url: RUNBOOK, dashboard_url: DASHBOARD },
      };
      const hold = { labels: { alertname: n('HoldFlow'), severity: 'sev2', kind: 'flow', event_id: E, journey: 'hold' }, annotations: { summary: 'E1 홀드 처리량 급감', runbook_url: RUNBOOK, dashboard_url: DASHBOARD } };
      const sev3 = { labels: { alertname: n('Hygiene'), severity: 'sev3', kind: 'hygiene' }, annotations: { summary: 'E1 런북 없는 위생 경보', dashboard_url: DASHBOARD } };

      // 억제가 확실히 걸리게 누르는 SEV1을 먼저 넣고 ops-svc에 닿을 때까지 기다린다
      await pushAlerts(am!, [sev1]);
      const a1 = await alertNamed(am!, sev1.labels.alertname);
      await until('SEV1 웹훅 기록', WAIT, () => latest(a1.fingerprint), (r) => r?.status === 'FIRING', am);
      await pushAlerts(am!, [sameJourney, hold, sev3]);
      const a2 = await alertNamed(am!, sameJourney.labels.alertname);
      const aHold = await alertNamed(am!, hold.labels.alertname);
      const a3 = await alertNamed(am!, sev3.labels.alertname);
      await until('hold SEV2·SEV3 웹훅 기록', WAIT, () => rowsOf([aHold.fingerprint, a3.fingerprint]), (r) => r.length === 2, am);

      // ① 같은 여정 SEV2는 Alertmanager에서 눌렸고(suppressed, inhibitedBy SEV1) 웹훅으로 오지 않았다
      const amState = (await listAlerts(am!)).find((a) => a.fingerprint === a2.fingerprint)!;
      expect(amState.status.state).toBe('suppressed');
      expect(amState.status.inhibitedBy ?? []).toContain(a1.fingerprint);
      expect(await rowsOf([a2.fingerprint])).toEqual([]);
      expect((await rowsOf([a1.fingerprint, aHold.fingerprint, a3.fingerprint])).map((r) => [r.alert_id, r.status, r.folded_under])).toEqual(
        expect.arrayContaining([
          [a1.fingerprint, 'FIRING', null],
          [aHold.fingerprint, 'FIRING', null],
          [a3.fingerprint, 'FIRING', null],
        ]),
      );

      // ② 동기화 한 틱 뒤 같은 여정 SEV2가 SEV1 아래로 접혀 기록되고 목록 본문에 그 값이 있다
      await sync.tick();
      expect(await counterValue('ops_alertmanager_sync_failures_total')).toBe(0);
      expect(await latest(a2.fingerprint)).toEqual({ alert_id: a2.fingerprint, status: 'FIRING', folded_under: a1.fingerprint });
      const l = await listBody();
      const byId = new Map(l.items.map((x) => [x.alertId, x]));
      expect(byId.get(a2.fingerprint)).toMatchObject({ alertId: a2.fingerprint, status: 'firing', severity: 'SEV2', kind: 'flow', eventId: E, journey: 'payment_accept', foldedUnder: a1.fingerprint });
      expect(byId.get(a1.fingerprint)).toMatchObject({ alertId: a1.fingerprint, severity: 'SEV1', kind: 'slo', eventId: E, journey: 'payment_accept', runbookUrl: RUNBOOK, dashboardUrl: DASHBOARD });
      expect(byId.get(a1.fingerprint)!.foldedUnder).toBeUndefined();
      expect(byId.get(aHold.fingerprint)).toMatchObject({ journey: 'hold', eventId: E });
      expect(byId.get(aHold.fingerprint)!.foldedUnder).toBeUndefined();
      // description 주석·목록 밖 라벨은 목록 본문 어디에도 없다
      expect(l.raw).not.toContain(DESCRIPTION_MARK);
      expect(l.raw).not.toContain(ACCOUNT_ID);

      // ③ 런북 없음 지표(긁기 글의 ops_alert_runbook_missing_total)는 SEV3 하나만큼 올랐다(웹훅·동기화 어느 길로 넣었든 행마다 한 번)
      expect((await counterValue('ops_alert_runbook_missing_total')) - missingBefore).toBe(1);

      // ④ SEV1을 풀면(같은 라벨, 지난 endsAt) RESOLVED가 되고, 다음 틱 뒤 SEV2의 접기가 지워진다
      await pushAlerts(am!, [{ ...sev1, startsAt: a1.startsAt, endsAt: new Date(Date.now() - 1_000).toISOString() }]);
      await until('SEV1 해제 웹훅 기록', WAIT, () => latest(a1.fingerprint), (r) => r?.status === 'RESOLVED', am);
      await until(
        '동기화 뒤 SEV2 접기 지움',
        WAIT,
        async () => {
          await sync.tick();
          return latest(a2.fingerprint);
        },
        (r) => r?.status === 'FIRING' && r.folded_under === null,
        am,
      );
      const after = new Map((await listBody()).items.map((x) => [x.alertId, x]));
      expect(after.get(a1.fingerprint)).toMatchObject({ status: 'resolved', endsAt: expect.any(String) });
      expect(after.get(a2.fingerprint)!.foldedUnder).toBeUndefined();
      expect((await counterValue('ops_alert_runbook_missing_total')) - missingBefore).toBe(1);
    },
    T,
  );

  test(
    'OPS-140-S5-E1 ⑤ 틀린 토큰 파일로 띄운 Alertmanager의 경보는 기록 0이고 Alertmanager의 웹훅 실패 지표가 오른다',
    async () => {
      const wrongRcv = await startOtherReceivers();
      const wrongAm = await startAlertmanager({ secrets: secretsFor(wrongRcv, { url: `http://${CONTAINER_HOST}:${listener!.port}${ALERT_WEBHOOK_PATH}`, token: WRONG_TOKEN }) });
      try {
        const name = `OpsFiveE1WrongToken${randomUUID().slice(0, 8)}`;
        const rejectedBefore = (logText.match(/"event":"alert_webhook_rejected"/g) ?? []).length;
        await pushAlerts(wrongAm, [{ labels: { alertname: name, severity: 'sev2', kind: 'flow' }, annotations: { summary: 'E1 ⑤', runbook_url: RUNBOOK, dashboard_url: DASHBOARD } }]);
        const a = await alertNamed(wrongAm, name);
        await until('웹훅 실패 지표', WAIT, () => amMetricSum(wrongAm, 'alertmanager_notifications_failed_total', { integration: 'webhook' }), (v) => v >= 1, wrongAm);
        expect(await rowsOf([a.fingerprint])).toEqual([]);
        const rejected = logText
          .split('\n')
          .filter((l) => l.startsWith('{'))
          .map((l) => JSON.parse(l) as Record<string, unknown>)
          .filter((l) => l.event === 'alert_webhook_rejected');
        expect(rejected.length).toBeGreaterThan(rejectedBefore);
        expect(rejected.at(-1)!.reason).toBe('mismatch');
        expect(logText).not.toContain(WRONG_TOKEN);
        expect(logText).not.toContain(TOKEN);
      } finally {
        wrongAm.stop();
        await closeReceivers(wrongRcv);
      }
    },
    T,
  );
});

describe('C-T55 경보 링크 허용 목록(ops-svc 몫)', () => {
  test(
    'C-T55 ①~⑤ 실제 Alertmanager 웹훅으로 받은 링크 다섯 가운데 ①만 지표가 오르지 않고 ②~⑤와 런북 빈 경보가 하나씩 오르며, 목록 본문에는 받은 주소가 그대로 있고 경보 주소로 나간 연결은 0이다',
    async () => {
      const run = randomUUID().slice(0, 8);
      const before = await counterValue('ops_alert_runbook_missing_total');
      const explore = `${linkBase}/explore/${run}`;
      const cases: { key: string; runbook: string | undefined; dashboard: string }[] = [
        { key: 'One', runbook: `https://runbook.ops.test/c-t55-1-${run}`, dashboard: `https://grafana.ops.test/d/c-t55-1-${run}` },
        { key: 'Two', runbook: `http://runbook.ops.test/c-t55-2-${run}`, dashboard: DASHBOARD },
        { key: 'Three', runbook: `https://wiki.c-t55.example/c-t55-3-${run}`, dashboard: `${linkBase.replace('http:', 'https:')}/d/c-t55-3` },
        { key: 'Four', runbook: `javascript:fetch('${linkBase}/c-t55-4')`, dashboard: `data:text/html,c-t55-4-${run}` },
        { key: 'Five', runbook: `https://runbook.ops.test.evil.example/c-t55-5-${run}`, dashboard: DASHBOARD },
        { key: 'Empty', runbook: undefined, dashboard: DASHBOARD },
      ];
      await pushAlerts(
        am!,
        cases.map((c) => ({
          labels: { alertname: `CtfiveFive${c.key}${run}`, severity: 'sev3', kind: 'hygiene' },
          annotations: { summary: `C-T55 ${c.key}`, ...(c.runbook !== undefined ? { runbook_url: c.runbook } : {}), dashboard_url: c.dashboard, explore_url: explore },
        })),
      );
      const fps = new Map<string, string>();
      for (const c of cases) fps.set(c.key, (await alertNamed(am!, `CtfiveFive${c.key}${run}`)).fingerprint);
      await until('C-T55 경보 여섯 기록', WAIT, () => rowsOf([...fps.values()]), (r) => r.length === cases.length, am);

      // ②③④⑤와 런북 빈 경보가 하나씩(①은 0)
      expect((await counterValue('ops_alert_runbook_missing_total')) - before).toBe(5);
      const items = new Map((await listBody()).items.map((x) => [x.alertId, x]));
      for (const c of cases) {
        const item = items.get(fps.get(c.key)!);
        expect(item, c.key).toMatchObject({ dashboardUrl: c.dashboard, exploreUrl: explore });
        expect(item!.runbookUrl, c.key).toBe(c.runbook);
      }
      await new Promise((r) => setImmediate(r));
      expect(linkConnections).toBe(0);
    },
    T,
  );
});
