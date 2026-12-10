// OPS-140-S5-W1·W2·L1 Alertmanager → ops-svc 경보 웹훅 받기와 링크 판정(F-01-11-s5 계획 §3.4·§3.6·§3.7·§4.1, 시험 먼저 ADR-0372).
// 정본: docs/features/control-tower.md §8(254행: 웹훅·메시 신원 alertmanager만·alertId = 지문·런북 없음·링크 허용 목록·ops-svc는 경보 주소를 부르지 않음),
//       docs/observability.md §5 '콘솔이 경보를 받는 길'·'문구에 싣는 것'(라벨 다섯·주석 넷만, description과 그 밖의 라벨은 싣지 않음),
//       docs/data.md ops_alert_record(title = summary를 maskPiiText로 가린 글, 없으면 경보 이름, alert_id마다 FIRING 행 하나),
//       docs/security/asvs/control-tower.md 1.5.2(웹훅 본문 __proto__·constructor 거부), ADR-0447 결정 1·3(전용 포트·Bearer 토큰·401과 보안 사건 로그 줄),
//       docs/features/control-tower.md C-T55(549행: 링크 판정 ①~⑤와 '경보 주소로 나간 연결 0').
// 계획 §3.4의 [가정]: 본문 상한 1 MiB, 다른 경로 404·다른 메서드 405, 토큰이 없을 때는 InternalTokenGuard와 같은 규칙(local·ci만 통과).
//
// 시험이 쓰는 연결 자리(계획 §3.4·§3.6 그대로. 모두 src/modules/alerts/index.ts에서 내보낸다):
// - ALERT_WEBHOOK_PATH, startAlertWebhookListener({ port, token, tokenRequired, receive, logger }) → { port, close() }
//   logger는 @peaket/platform의 PlatformLogger다(보안 사건 줄은 { event: 'alert_webhook_rejected', reason: 'missing'|'mismatch' }).
// - ReceiveAlertmanagerWebhook({ store, links, runbookMissing, now }).handle(body) → { status: 200 | 400 | 503 }
// - 포트 AlertRecordStore(upsertFiring·resolve·setFold·listFiring)와 짝 가짜 MemoryAlertRecordStore(인자 없는 생성자)
// - allowedAlertLink(url, hosts), AlertLinkPolicy { hosts, grafanaBase? }
// 저장 값은 포트 경계(AlertRecordStore)에서 본다: 아래 RecordingStore는 포트를 implements하고 진짜 메모리 저장소를 그대로 부르면서 받은 값만 적는다(통과 감시).
// W2·L1 ⑪은 실제 소켓을 연다(전용 리스너의 경로·메서드·본문 상한·인증과 '나간 연결 0'은 메모리 전송으로 볼 수 없다).
import { createPlatformLogger, systemClock } from '@peaket/platform';
import { createServer, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Writable } from 'node:stream';
import { afterEach, describe, expect, test } from 'vitest';
import {
  ALERT_WEBHOOK_PATH,
  MemoryAlertRecordStore,
  ReceiveAlertmanagerWebhook,
  allowedAlertLink,
  startAlertWebhookListener,
  type AlertLinkPolicy,
  type AlertRecordStore,
} from '../src/modules/alerts/index.js';

const NOW = Date.parse('2026-12-08T05:00:00.000Z');
const E = '7d0c2b1e-4a5f-4c3d-9e8f-1a2b3c4d5e6f';
/** 허용 호스트(계획 §4.1 L1: runbook.ops.test·grafana.ops.test) */
const HOSTS: ReadonlySet<string> = new Set(['runbook.ops.test', 'grafana.ops.test']);
const RUNBOOK = 'https://runbook.ops.test/RB-07';
const DASHBOARD = 'https://grafana.ops.test/d/peaket-onsale?var-event=x';
const EXPLORE = 'https://grafana.ops.test/explore?left=s5';
/** 시험 토큰(32바이트 무작위 꼴, secrets-and-keys 'ops-svc 경보 웹훅 토큰') */
const TOKEN = 's5-webhook-token-3f9a1c7e5b2d8046a1f3';
const WRONG_TOKEN = 's5-wrong-token-c4e2a9b7d1f05836e2b4';
/** 가림 표시(packages/platform/src/pii-patterns.json의 mask, docs/observability.md §7 '2차 마스킹 정규식 원천') */
const MASK = '[REDACTED]';

type UpsertInput = Parameters<AlertRecordStore['upsertFiring']>[0];
type ResolveInput = Parameters<AlertRecordStore['resolve']>[0];
type FoldInput = Parameters<AlertRecordStore['setFold']>[0];

/** 포트 경계 통과 감시: 진짜 메모리 저장소를 부르고 받은 값과 결과만 적는다. failOn의 지문은 저장 실패처럼 던진다 */
class RecordingStore implements AlertRecordStore {
  readonly inner = new MemoryAlertRecordStore();
  readonly upserts: UpsertInput[] = [];
  readonly inserted: boolean[] = [];
  readonly resolves: ResolveInput[] = [];
  readonly folds: (FoldInput & { changed: boolean })[] = [];
  readonly failOn = new Set<string>();
  async upsertFiring(i: UpsertInput): Promise<{ inserted: boolean }> {
    this.upserts.push(i);
    if (this.failOn.has(i.alertId)) throw new Error('ops db: connection terminated');
    const r = await this.inner.upsertFiring(i);
    this.inserted.push(r.inserted);
    return r;
  }
  async resolve(i: ResolveInput): Promise<boolean> {
    this.resolves.push(i);
    if (this.failOn.has(i.alertId)) throw new Error('ops db: connection terminated');
    return this.inner.resolve(i);
  }
  async setFold(i: FoldInput): Promise<boolean> {
    const changed = await this.inner.setFold(i);
    this.folds.push({ ...i, changed });
    return changed;
  }
  listFiring(): ReturnType<AlertRecordStore['listFiring']> {
    return this.inner.listFiring();
  }
}

class Counter {
  n = 0;
  inc(): void {
    this.n++;
  }
}

function harness(links: AlertLinkPolicy = { hosts: HOSTS }) {
  const store = new RecordingStore();
  const runbookMissing = new Counter();
  const receive = new ReceiveAlertmanagerWebhook({ store, links, runbookMissing, now: () => NOW });
  return { store, runbookMissing, receive };
}

interface WebhookAlert {
  status: 'firing' | 'resolved';
  fingerprint: string;
  startsAt: string;
  endsAt?: string;
  labels: Record<string, string>;
  annotations?: Record<string, string>;
}
/** Alertmanager 웹훅 판 4 본문(발생 경보의 endsAt은 Alertmanager가 보내는 영(0)시각) */
const webhook = (alerts: WebhookAlert[]) => ({
  receiver: 'ops-svc',
  status: alerts.some((a) => a.status === 'firing') ? 'firing' : 'resolved',
  alerts: alerts.map((a) => ({
    status: a.status,
    labels: a.labels,
    annotations: a.annotations ?? {},
    startsAt: a.startsAt,
    endsAt: a.endsAt ?? '0001-01-01T00:00:00Z',
    generatorURL: 'http://prometheus.observability:9090/graph',
    fingerprint: a.fingerprint,
  })),
  groupLabels: {},
  commonLabels: {},
  commonAnnotations: {},
  externalURL: 'http://alertmanager.observability:9093',
  version: '4',
  groupKey: '{}/{severity=~"sev1|sev2|sev3"}:{alertname="x"}',
  truncatedAlerts: 0,
});

const FP1 = 'a1b2c3d4e5f60718';
const FP2 = 'b2c3d4e5f6071829';
const FP3 = 'c3d4e5f60718293a';
const STARTS = '2026-12-08T04:58:30.250Z';
const STARTS_LATER = '2026-12-08T05:20:00.000Z';

/** 런북·대시보드가 허용 주소인 SEV2 발생 경보 하나 */
const firing = (fingerprint: string, over: Partial<WebhookAlert> = {}): WebhookAlert => ({
  status: 'firing',
  fingerprint,
  startsAt: STARTS,
  labels: { alertname: 'OpsFiveFlowDrop', severity: 'sev2', kind: 'flow' },
  annotations: { summary: '처리량 급감', runbook_url: RUNBOOK, dashboard_url: DASHBOARD },
  ...over,
});

describe('OPS-140-S5-W1 웹훅 본문 → 경보 기록', () => {
  test('OPS-140-S5-W1 ① firing 경보 하나를 지문·대문자 심각도·event_id·journey·dependency·세 주소·title·startsAt으로 저장한다', async () => {
    const h = harness();
    const r = await h.receive.handle(
      webhook([
        {
          status: 'firing',
          fingerprint: FP1,
          startsAt: STARTS,
          labels: { alertname: 'PaymentAcceptBudgetBurn', severity: 'sev1', kind: 'slo', event_id: E, journey: 'payment_accept', dependency: 'toss' },
          annotations: { summary: '결제 접수 에러 버짓 소진', runbook_url: RUNBOOK, dashboard_url: DASHBOARD, explore_url: EXPLORE },
        },
      ]),
    );
    expect(r).toEqual({ status: 200 });
    expect(h.store.upserts).toEqual([
      {
        alertId: FP1,
        severity: 'SEV1',
        kind: 'slo',
        title: '결제 접수 에러 버짓 소진',
        startsAtMs: Date.parse(STARTS),
        eventId: E,
        journey: 'payment_accept',
        dependency: 'toss',
        runbookUrl: RUNBOOK,
        dashboardUrl: DASHBOARD,
        exploreUrl: EXPLORE,
        receivedAtMs: NOW,
      },
    ]);
    expect(await h.store.listFiring()).toEqual([{ alertId: FP1 }]);
  });

  test('OPS-140-S5-W1 ①-2 summary가 없으면 title은 경보 이름이고, UUID가 아닌 event_id는 남기지 않는다', async () => {
    const h = harness();
    await h.receive.handle(
      webhook([firing(FP1, { labels: { alertname: 'OpsFiveNoSummary', severity: 'sev3', kind: 'hygiene', event_id: 'e1' }, annotations: { runbook_url: RUNBOOK, dashboard_url: DASHBOARD } })]),
    );
    expect(h.store.upserts).toHaveLength(1);
    expect(h.store.upserts[0]!.title).toBe('OpsFiveNoSummary');
    expect(h.store.upserts[0]!.severity).toBe('SEV3');
    expect(h.store.upserts[0]!.eventId).toBeUndefined();
  });

  test('OPS-140-S5-W1 ② severity가 none·warning·없음인 경보는 저장하지 않고 200이다', async () => {
    const h = harness();
    const r = await h.receive.handle(
      webhook([
        firing(FP1, { labels: { alertname: 'Watchdog', severity: 'none', kind: 'control' } }),
        firing(FP2, { labels: { alertname: 'OpsFiveWarning', severity: 'warning', kind: 'flow' } }),
        firing(FP3, { labels: { alertname: 'OpsFiveNoSeverity', kind: 'flow' } }),
      ]),
    );
    expect(r).toEqual({ status: 200 });
    expect(h.store.upserts).toEqual([]);
    expect(h.store.resolves).toEqual([]);
    expect(await h.store.listFiring()).toEqual([]);
  });

  test('OPS-140-S5-W1 ③ 같은 지문·같은 startsAt 두 번은 행 하나이고, 다른 startsAt이면 새 행이 되고 앞 행은 RESOLVED다', async () => {
    const h = harness();
    expect(await h.receive.handle(webhook([firing(FP1)]))).toEqual({ status: 200 });
    expect(await h.receive.handle(webhook([firing(FP1)]))).toEqual({ status: 200 });
    expect(h.store.inserted).toEqual([true, false]);
    expect(await h.store.listFiring()).toEqual([{ alertId: FP1 }]);

    // 다시 울림(새 startsAt): 새 행이고, 지문마다 FIRING 행은 하나뿐이다
    expect(await h.receive.handle(webhook([firing(FP1, { startsAt: STARTS_LATER })]))).toEqual({ status: 200 });
    expect(h.store.inserted).toEqual([true, false, true]);
    expect(await h.store.listFiring()).toEqual([{ alertId: FP1 }]);
    // 앞 행(처음 startsAt)은 이미 풀렸다: 그 행을 다시 풀면 '없던 FIRING 행'이다
    expect(await h.store.inner.resolve({ alertId: FP1, startsAtMs: Date.parse(STARTS), endsAtMs: NOW })).toBe(false);
    // 새 행은 아직 걸려 있다
    expect(await h.store.inner.resolve({ alertId: FP1, startsAtMs: Date.parse(STARTS_LATER), endsAtMs: NOW })).toBe(true);
  });

  test('OPS-140-S5-W1 ④ resolved는 그 행을 endsAt으로 풀고, 모르는 지문의 resolved는 200이며 행이 생기지 않는다', async () => {
    const h = harness();
    await h.receive.handle(webhook([firing(FP1)]));
    const ENDS = '2026-12-08T05:03:00.500Z';
    expect(await h.receive.handle(webhook([{ ...firing(FP1), status: 'resolved', endsAt: ENDS }]))).toEqual({ status: 200 });
    expect(h.store.resolves).toHaveLength(1);
    expect(h.store.resolves[0]).toMatchObject({ alertId: FP1, endsAtMs: Date.parse(ENDS) });
    expect(await h.store.listFiring()).toEqual([]);

    const unknown = harness();
    expect(await unknown.receive.handle(webhook([{ ...firing(FP2), status: 'resolved', endsAt: ENDS }]))).toEqual({ status: 200 });
    expect(unknown.store.upserts).toEqual([]);
    expect(await unknown.store.listFiring()).toEqual([]);
  });

  test('OPS-140-S5-W1 ⑤ description 주석과 목록 밖 라벨(account_id)의 값은 저장 값 어디에도 없다', async () => {
    const h = harness();
    const DESCRIPTION_MARK = 's5-description-mark-71c4';
    const ACCOUNT_ID = 'acct-s5-9e2b';
    await h.receive.handle(
      webhook([
        firing(FP1, {
          labels: { alertname: 'OpsFivePiiLabels', severity: 'sev2', kind: 'slo', event_id: E, journey: 'hold', account_id: ACCOUNT_ID, pod: 'ops-svc-7f9c' },
          annotations: { summary: '좌석 홀드 지연', description: `${DESCRIPTION_MARK} 문의자 메모`, runbook_url: RUNBOOK, dashboard_url: DASHBOARD },
        }),
      ]),
    );
    expect(h.store.upserts).toHaveLength(1);
    const saved = JSON.stringify(h.store.upserts);
    expect(saved).not.toContain(DESCRIPTION_MARK);
    expect(saved).not.toContain(ACCOUNT_ID);
    expect(saved).not.toContain('ops-svc-7f9c');
    // 남기는 칸은 정한 것뿐이다(라벨 다섯·주석 넷에서 온 칸, observability §5 '문구에 싣는 것')
    const keys = Object.entries(h.store.upserts[0]!)
      .filter(([, v]) => v !== undefined)
      .map(([k]) => k);
    expect(keys.sort()).toEqual(['alertId', 'dashboardUrl', 'eventId', 'journey', 'kind', 'receivedAtMs', 'runbookUrl', 'severity', 'startsAtMs', 'title'].sort());
  });

  test('OPS-140-S5-W1 ⑥ summary에 든 이메일·전화번호 꼴은 title에서 가려진다', async () => {
    const h = harness();
    await h.receive.handle(webhook([firing(FP1, { annotations: { summary: '결제 문의 kim@example.com 연락 010-1234-5678', runbook_url: RUNBOOK, dashboard_url: DASHBOARD } })]));
    expect(h.store.upserts.map((u) => u.title)).toEqual([`결제 문의 ${MASK} 연락 ${MASK}`]);
  });

  test('OPS-140-S5-W1 ⑦ 저장소가 던지면 503이고, 경보 여럿 가운데 하나만 실패해도 503이다', async () => {
    const one = harness();
    one.store.failOn.add(FP1);
    expect(await one.receive.handle(webhook([firing(FP1)]))).toEqual({ status: 503 });

    const many = harness();
    many.store.failOn.add(FP2);
    expect(await many.receive.handle(webhook([firing(FP1), firing(FP2), firing(FP3)]))).toEqual({ status: 503 });

    const resolving = harness();
    resolving.store.failOn.add(FP3);
    expect(await resolving.receive.handle(webhook([{ ...firing(FP3), status: 'resolved', endsAt: STARTS_LATER }]))).toEqual({ status: 503 });
  });
});

// ---------------------------------------------------------------------------
// W2 전용 리스너(실제 소켓)
// ---------------------------------------------------------------------------

function logSink() {
  let text = '';
  const stream = new Writable({
    write(chunk, _enc, cb) {
      text += String(chunk);
      cb();
    },
  });
  const logger = createPlatformLogger({ service: 'ops-svc', env: 'ci', version: 'test', clock: systemClock, level: 'info', destination: stream });
  const lines = () =>
    text
      .split('\n')
      .filter((l) => l.startsWith('{'))
      .map((l) => JSON.parse(l) as Record<string, unknown>);
  return { logger, text: () => text, lines };
}

interface Sent {
  status: number;
  text: string;
}
/** node:http로 한 번 보낸다(본문은 글 그대로: __proto__ 키를 그대로 싣기 위해). 응답을 받으면 풀린다 */
function send(port: number, o: { method?: string; path?: string; token?: string | null; body?: string }): Promise<Sent> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (o.token) headers.authorization = `Bearer ${o.token}`;
    const req = request({ host: '127.0.0.1', port, method: o.method ?? 'POST', path: o.path ?? ALERT_WEBHOOK_PATH, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    if (o.body !== undefined) req.write(o.body);
    req.end();
  });
}

const opened: { close(): Promise<void> }[] = [];
afterEach(async () => {
  for (const c of opened.splice(0).reverse()) await c.close();
});

async function listener(o: { token?: string; tokenRequired?: boolean } = {}) {
  const h = harness();
  const logs = logSink();
  // real-time: 전용 리스너의 경로·메서드·본문 상한·인증은 실제 소켓으로만 본다 OPS-140-S5-W2
  const l = await startAlertWebhookListener({ port: 0, token: 'token' in o ? o.token : TOKEN, tokenRequired: o.tokenRequired ?? true, receive: h.receive, logger: logs.logger });
  opened.push(l);
  expect(l.port).toBeGreaterThan(0);
  return { ...h, logs, port: l.port };
}

const okBody = () => JSON.stringify(webhook([firing(FP1)]));

describe('OPS-140-S5-W2 전용 리스너', () => {
  test('OPS-140-S5-W2 ① 토큰 없음·틀린 토큰은 401이고 저장 0, 보안 사건 로그 줄이 하나씩이며 로그 어디에도 보낸 토큰 글이 없다', async () => {
    const h = await listener();
    expect((await send(h.port, { token: null, body: okBody() })).status).toBe(401);
    expect((await send(h.port, { token: WRONG_TOKEN, body: okBody() })).status).toBe(401);
    expect(h.store.upserts).toEqual([]);
    const rejected = h.logs.lines().filter((l) => l.event === 'alert_webhook_rejected');
    expect(rejected.map((l) => l.reason)).toEqual(['missing', 'mismatch']);
    expect(h.logs.text()).not.toContain(WRONG_TOKEN);
    expect(h.logs.text()).not.toContain(TOKEN);
  });

  test('OPS-140-S5-W2 ② 맞는 토큰은 200이고 경보를 저장한다', async () => {
    const h = await listener();
    expect((await send(h.port, { token: TOKEN, body: okBody() })).status).toBe(200);
    expect(h.store.upserts.map((u) => u.alertId)).toEqual([FP1]);
    expect(h.logs.lines().filter((l) => l.event === 'alert_webhook_rejected')).toEqual([]);
    expect(h.logs.text()).not.toContain(TOKEN);
  });

  test('OPS-140-S5-W2 ③ 다른 경로는 404, 웹훅 경로의 GET은 405다', async () => {
    const h = await listener();
    expect((await send(h.port, { token: TOKEN, path: '/internal/v1/ops-alerts', body: okBody() })).status).toBe(404);
    expect((await send(h.port, { token: TOKEN, path: '/v1/ops/alerts', body: okBody() })).status).toBe(404);
    expect((await send(h.port, { token: TOKEN, path: '/', body: okBody() })).status).toBe(404);
    expect((await send(h.port, { token: TOKEN, method: 'GET' })).status).toBe(405);
    expect(h.store.upserts).toEqual([]);
  });

  test('OPS-140-S5-W2 ④ 본문 JSON 틀림·alerts 없음·지문 꼴 틀림은 400이고 저장 0이다', async () => {
    const h = await listener();
    expect((await send(h.port, { token: TOKEN, body: '{"version":"4","alerts":[' })).status).toBe(400);
    expect((await send(h.port, { token: TOKEN, body: JSON.stringify({ version: '4', receiver: 'ops-svc' }) })).status).toBe(400);
    // 지문은 16진 16자(계획 §3.4)
    for (const bad of ['xyz', 'A1B2C3D4E5F6071G', 'a1b2c3d4e5f6071', 'a1b2c3d4e5f607182']) {
      expect((await send(h.port, { token: TOKEN, body: JSON.stringify(webhook([firing(bad)])) })).status, bad).toBe(400);
    }
    expect(h.store.upserts).toEqual([]);
  });

  test('OPS-140-S5-W2 ⑤ [ASVS v5.0.0-1.5.2] 최상위·labels·annotations 안의 __proto__·constructor 키는 각각 400이다', async () => {
    const h = await listener();
    const alert = (labels: string, annotations: string) =>
      `{"status":"firing","labels":${labels},"annotations":${annotations},"startsAt":"${STARTS}","endsAt":"0001-01-01T00:00:00Z","generatorURL":"","fingerprint":"${FP1}"}`;
    const okLabels = '{"alertname":"OpsFiveProto","severity":"sev2","kind":"flow"}';
    const okAnnotations = `{"summary":"x","runbook_url":"${RUNBOOK}","dashboard_url":"${DASHBOARD}"}`;
    const body = (top: string, a: string) => `{${top}"version":"4","receiver":"ops-svc","status":"firing","alerts":[${a}]}`;
    const cases: Record<string, string> = {
      '최상위 __proto__': body('"__proto__":{"polluted":"1"},', alert(okLabels, okAnnotations)),
      '최상위 constructor': body('"constructor":{"prototype":{"polluted":"1"}},', alert(okLabels, okAnnotations)),
      'labels __proto__': body('', alert('{"alertname":"OpsFiveProto","severity":"sev2","kind":"flow","__proto__":"x"}', okAnnotations)),
      'labels constructor': body('', alert('{"alertname":"OpsFiveProto","severity":"sev2","kind":"flow","constructor":"x"}', okAnnotations)),
      'annotations __proto__': body('', alert(okLabels, `{"summary":"x","__proto__":"y","runbook_url":"${RUNBOOK}"}`)),
      'annotations constructor': body('', alert(okLabels, `{"summary":"x","constructor":"y","runbook_url":"${RUNBOOK}"}`)),
    };
    // 거르는 판이 바른 본문까지 막지 않는다(같은 꼴의 깨끗한 본문은 200)
    expect((await send(h.port, { token: TOKEN, body: body('', alert(okLabels, okAnnotations)) })).status).toBe(200);
    for (const [name, raw] of Object.entries(cases)) expect((await send(h.port, { token: TOKEN, body: raw })).status, name).toBe(400);
    expect(h.store.upserts).toHaveLength(1);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  test('OPS-140-S5-W2 ⑥ 1 MiB 넘는 본문은 저장 없이 413이다', async () => {
    const h = await listener();
    const big = JSON.stringify(webhook([firing(FP1, { annotations: { summary: 'x'.repeat(1024 * 1024 + 16), runbook_url: RUNBOOK, dashboard_url: DASHBOARD } })]));
    expect(big.length).toBeGreaterThan(1024 * 1024);
    expect((await send(h.port, { token: TOKEN, body: big })).status).toBe(413);
    expect(h.store.upserts).toEqual([]);
  });

  test('OPS-140-S5-W2 ⑦ 토큰이 꼭 있어야 하는데(local·ci 밖) 없으면 리스너를 열지 않는다', async () => {
    const h = harness();
    const logs = logSink();
    // real-time: 시작을 막는지(포트를 열지 않는지)는 실제 시작 함수로 본다 OPS-140-S5-W2
    await expect(startAlertWebhookListener({ port: 0, token: undefined, tokenRequired: true, receive: h.receive, logger: logs.logger })).rejects.toThrow();
    await expect(startAlertWebhookListener({ port: 0, token: '', tokenRequired: true, receive: h.receive, logger: logs.logger })).rejects.toThrow();
  });

  test('OPS-140-S5-W2 ⑦-2 local·ci처럼 토큰이 꼭 있지 않으면 토큰 없이 연 리스너가 Authorization 없는 요청을 받는다', async () => {
    const h = await listener({ token: undefined, tokenRequired: false });
    expect((await send(h.port, { token: null, body: okBody() })).status).toBe(200);
    expect(h.store.upserts.map((u) => u.alertId)).toEqual([FP1]);
  });
});

// ---------------------------------------------------------------------------
// L1 링크 판정과 ops_alert_runbook_missing_total
// ---------------------------------------------------------------------------

describe('OPS-140-S5-L1 링크 판정과 런북 없음 지표', () => {
  /** 경보 하나를 받고 지표 증가분을 돌려준다 */
  async function missingFor(annotations: Record<string, string>, links: AlertLinkPolicy = { hosts: HOSTS }): Promise<number> {
    const h = harness(links);
    expect(await h.receive.handle(webhook([firing(FP1, { annotations: { summary: 'L1', ...annotations } })]))).toEqual({ status: 200 });
    expect(h.store.upserts).toHaveLength(1);
    return h.runbookMissing.n;
  }

  test('OPS-140-S5-L1 ① 허용 호스트의 https 런북·대시보드면 지표가 오르지 않는다', async () => {
    expect(await missingFor({ runbook_url: RUNBOOK, dashboard_url: DASHBOARD })).toBe(0);
  });

  test('OPS-140-S5-L1 ② 런북이 빈 글이거나 없으면 +1', async () => {
    expect(await missingFor({ runbook_url: '', dashboard_url: DASHBOARD })).toBe(1);
    expect(await missingFor({ dashboard_url: DASHBOARD })).toBe(1);
    expect(await missingFor({ runbook_url: '   ', dashboard_url: DASHBOARD })).toBe(1);
  });

  test('OPS-140-S5-L1 ③ http:// 런북은 +1', async () => {
    expect(await missingFor({ runbook_url: 'http://runbook.ops.test/RB-07', dashboard_url: DASHBOARD })).toBe(1);
  });

  test('OPS-140-S5-L1 ④ 목록 밖 호스트는 +1', async () => {
    expect(await missingFor({ runbook_url: 'https://wiki.unknown.example/RB-07', dashboard_url: DASHBOARD })).toBe(1);
  });

  test('OPS-140-S5-L1 ⑤ javascript:·data: 주소는 +1', async () => {
    expect(await missingFor({ runbook_url: 'javascript:alert(document.domain)', dashboard_url: DASHBOARD })).toBe(1);
    expect(await missingFor({ runbook_url: 'data:text/html,<script>alert(1)</script>', dashboard_url: DASHBOARD })).toBe(1);
  });

  test('OPS-140-S5-L1 ⑥ 허용 이름이 앞에 붙은 다른 호스트는 +1', async () => {
    expect(await missingFor({ runbook_url: 'https://runbook.ops.test.evil.example/RB-07', dashboard_url: DASHBOARD })).toBe(1);
  });

  test('OPS-140-S5-L1 ⑦ 사용자 정보를 단 주소는 +1', async () => {
    expect(await missingFor({ runbook_url: 'https://runbook.ops.test@evil.example/', dashboard_url: DASHBOARD })).toBe(1);
  });

  test('OPS-140-S5-L1 ⑧ 포트를 붙인 허용 호스트는 +1', async () => {
    expect(await missingFor({ runbook_url: 'https://runbook.ops.test:8443/RB-07', dashboard_url: DASHBOARD })).toBe(1);
  });

  test('OPS-140-S5-L1 ⑧-2 대시보드가 비었거나 허용 밖이어도 +1이고, 런북·대시보드가 둘 다 틀려도 행마다 한 번이다', async () => {
    expect(await missingFor({ runbook_url: RUNBOOK })).toBe(1);
    expect(await missingFor({ runbook_url: RUNBOOK, dashboard_url: 'http://grafana.ops.test/d/x' })).toBe(1);
    expect(await missingFor({ runbook_url: RUNBOOK, dashboard_url: 'https://grafana.ops.test.evil.example/d/x' })).toBe(1);
    expect(await missingFor({ runbook_url: 'javascript:void(0)', dashboard_url: 'data:,x' })).toBe(1);
  });

  test('OPS-140-S5-L1 ⑨ 같은 행을 웹훅으로 두 번 받아도 +1뿐이고, 다시 울린 새 startsAt에는 +1 더 오른다', async () => {
    const h = harness();
    const noRunbook = { summary: 'L1 ⑨', dashboard_url: DASHBOARD };
    await h.receive.handle(webhook([firing(FP1, { annotations: noRunbook })]));
    await h.receive.handle(webhook([firing(FP1, { annotations: noRunbook })]));
    expect(h.runbookMissing.n).toBe(1);
    await h.receive.handle(webhook([firing(FP1, { annotations: noRunbook, startsAt: STARTS_LATER })]));
    expect(h.runbookMissing.n).toBe(2);
  });

  test('OPS-140-S5-L1 ⑩ 상대 대시보드 /d/x는 Grafana 원점이 있으면 그 원점을 붙여 저장하고 지표가 오르지 않으며, 원점이 없으면 +1', async () => {
    const withBase = harness({ hosts: HOSTS, grafanaBase: 'https://grafana.ops.test' });
    await withBase.receive.handle(webhook([firing(FP1, { annotations: { summary: 'L1 ⑩', runbook_url: RUNBOOK, dashboard_url: '/d/x' } })]));
    expect(withBase.store.upserts.map((u) => u.dashboardUrl)).toEqual(['https://grafana.ops.test/d/x']);
    expect(withBase.runbookMissing.n).toBe(0);

    expect(await missingFor({ runbook_url: RUNBOOK, dashboard_url: '/d/x' })).toBe(1);
    // '//'로 시작하는 주소는 원점을 붙이지 않는다(다른 호스트로 가는 상대 주소)
    const protocolRelative = harness({ hosts: HOSTS, grafanaBase: 'https://grafana.ops.test' });
    await protocolRelative.receive.handle(webhook([firing(FP1, { annotations: { summary: 'L1 ⑩', runbook_url: RUNBOOK, dashboard_url: '//evil.example/d/x' } })]));
    expect(protocolRelative.runbookMissing.n).toBe(1);
    // 받은 주소를 그대로 둔다(리뷰 FR-3): `new URL(raw, grafanaBase)`처럼 다른 절대 주소로 바꿔 저장하면 안 된다
    expect(protocolRelative.store.upserts[0]!.dashboardUrl).toBe('//evil.example/d/x');
  });

  test('OPS-140-S5-L1 ⑪ 어느 사례에서도 ops-svc는 경보에 실린 주소로 연결하지 않는다(시험 링크 서버가 받은 연결 0)', async () => {
    let connections = 0;
    // real-time: '나간 연결 0'은 실제로 듣는 서버의 연결 수로만 본다 OPS-140-S5-L1 ⑪
    const server: Server = createServer((_req, res) => res.end('ok'));
    server.on('connection', () => connections++);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    try {
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const links = [`${base}/rb`, `${base}/d/x`, `${base}/explore`, base.replace('http:', 'https:'), `javascript:fetch('${base}')`];
      // 링크 서버 호스트를 허용 목록에 넣은 판도 본다(허용이어도 부르지 않는다)
      for (const hosts of [HOSTS, new Set([...HOSTS, '127.0.0.1'])]) {
        for (const u of links) {
          const h = harness({ hosts, grafanaBase: base });
          await h.receive.handle(webhook([firing(FP1, { annotations: { summary: 'L1 ⑪', runbook_url: u, dashboard_url: u, explore_url: u } })]));
          expect(h.store.upserts).toHaveLength(1);
        }
      }
      await new Promise((r) => setImmediate(r));
      expect(connections).toBe(0);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  test('OPS-140-S5-L1 ⑫ allowedAlertLink는 콘솔 safeAlertHref와 같은 판정이다(https·사용자 정보 없음·포트 없음·호스트 정확히 같음)', () => {
    const cases: [string | undefined, boolean][] = [
      [RUNBOOK, true],
      [DASHBOARD, true],
      ['HTTPS://RUNBOOK.OPS.TEST/RB-07', true],
      [undefined, false],
      ['', false],
      ['http://runbook.ops.test/RB-07', false],
      ['https://wiki.unknown.example/RB-07', false],
      ['javascript:alert(1)', false],
      ['data:text/html,x', false],
      ['https://runbook.ops.test.evil.example/', false],
      ['https://evil.example/runbook.ops.test', false],
      ['https://runbook.ops.test@evil.example/', false],
      ['https://user:pw@runbook.ops.test/', false],
      ['https://runbook.ops.test:8443/', false],
      ['//runbook.ops.test/RB-07', false],
      ['/d/x', false],
      ['https://', false],
    ];
    expect(cases.map(([u]) => [u, allowedAlertLink(u, HOSTS)])).toEqual(cases);
  });
});
