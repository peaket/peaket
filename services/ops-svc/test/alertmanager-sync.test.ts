// OPS-140-S5-Y1·Y2·Y3 Alertmanager 경보 목록 동기화(억제 경보 접기·사라진 경보 풀기)와 조립(F-01-11-s5 계획 §3.5·§3.7·§4.1, 시험 먼저 ADR-0372).
// 정본: docs/observability.md §5 '경보 묶기와 억제'(437행: 억제된 경보는 지우지 않고 ops-svc가 경보 목록 API로 억제 상태를 30초 [가정]마다 읽어
//       콘솔은 그 SEV1 아래 접힌 줄로 보인다), §5 '콘솔이 경보를 받는 길'(억제 경보를 기록하고 foldedUnder를 채우며 목록에서 사라진 경보를 해제로 적는다),
//       docs/features/control-tower.md §8(254행), docs/data.md ops_alert_record(folded_under, 넣을 때·status나 folded_under가 바뀔 때만 알림 줄).
// 계획 §3.5의 [가정](감독 확정 §7 4): foldedUnder = inhibitedBy를 정렬해 목록에서 active인 첫 지문(없으면 정렬 첫 값), 침묵만이면 접지 않음,
//       성공한 읽기에서 연달아 2번 없으면 RESOLVED(ends_at = 그 틱 시각), 읽기 실패는 아무것도 바꾸지 않고 없어진 횟수도 올리지 않음,
//       GET /api/v2/alerts?active=true&silenced=true&inhibited=true&unprocessed=true, 시간 한도 5초, 주기 30초.
//
// 시험이 쓰는 연결 자리(계획 §3.5·§3.7. 모두 src/modules/alerts/index.ts에서 내보낸다):
// - ALERT_SYNC_INTERVAL_MS, ALERT_ABSENT_POLLS_TO_RESOLVE, 포트 AlertmanagerSource와 AlertmanagerListedAlert, HttpAlertmanagerSource({ baseUrl, timeoutMs? })
// - AlertmanagerSync({ source, store, links, runbookMissing, syncFailures, now }).tick()·start(intervalMs?)·stop()
// - 지표 어댑터 PromAlertSignals(리뷰 FR-1): runbookMissing·syncFailures가 { inc(): void } 포트이고
//   register(registry)로 서비스 레지스트리에 붙인다. 카운터 둘은 이름 그대로(ops_alert_runbook_missing_total·
//   ops_alertmanager_sync_failures_total), 라벨 없음, 시작 때 0이다(observability:288, §3.7). Y3 ④가 레지스트리 글로 본다.
// - 조립 alertmanagerFromEnv(env, { store, runbookMissing, syncFailures, now }) → { sync, webhook, links, warnings }
//   계획 §3.7의 반환 { sync, webhook, warnings }에 links(AlertLinkPolicy: PEAKET_OPS_ALERT_LINK_HOSTS·PEAKET_OPS_GRAFANA_URL을 읽은 값)를 더해 본다.
//   main.ts가 ReceiveAlertmanagerWebhook을 만들 때 같은 판정을 넘겨야 하므로 조립이 내놓는다(이 시험이 정한 자리).
//   webhook은 { port, token, tokenRequired }이고 tokenRequired는 PEAKET_ENV가 local·ci가 아닐 때 참이다(InternalTokenGuard와 같은 규칙).
// 저장소는 진짜 메모리 저장소(MemoryAlertRecordStore)를 포트 경계에서 감싼 통과 감시로 쓴다(바뀐 행·알림 줄 수를 센다).
import { PlatformMetrics, validateMetricRegistry } from '@peaket/platform';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  ALERT_ABSENT_POLLS_TO_RESOLVE,
  ALERT_SYNC_INTERVAL_MS,
  ALERT_WEBHOOK_PATH,
  AlertmanagerSync,
  HttpAlertmanagerSource,
  MemoryAlertRecordStore,
  PromAlertSignals,
  alertmanagerFromEnv,
  type AlertLinkPolicy,
  type AlertmanagerListedAlert,
  type AlertmanagerSource,
  type AlertRecordStore,
} from '../src/modules/alerts/index.js';

const T0 = Date.parse('2026-12-08T05:00:00.000Z');
const E = '7d0c2b1e-4a5f-4c3d-9e8f-1a2b3c4d5e6f';
const HOSTS: ReadonlySet<string> = new Set(['runbook.ops.test', 'grafana.ops.test']);
const LINKS: AlertLinkPolicy = { hosts: HOSTS };
const RUNBOOK = 'https://runbook.ops.test/RB-07';
const DASHBOARD = 'https://grafana.ops.test/d/peaket-onsale';
const STARTS = '2026-12-08T04:58:30.000Z';

// 지문(16진 16자). 정렬 차례 A < B < C < D
const A = '0a00000000000001';
const B = '0b00000000000002';
const C = '0c00000000000003';
const D = '0d00000000000004';

type UpsertInput = Parameters<AlertRecordStore['upsertFiring']>[0];
type ResolveInput = Parameters<AlertRecordStore['resolve']>[0];
type FoldInput = Parameters<AlertRecordStore['setFold']>[0];

/** 포트 경계 통과 감시: 진짜 메모리 저장소를 부르고 받은 값·결과만 적는다 */
class RecordingStore implements AlertRecordStore {
  readonly inner = new MemoryAlertRecordStore();
  readonly upserts: (UpsertInput & { inserted: boolean })[] = [];
  readonly resolves: (ResolveInput & { changed: boolean })[] = [];
  readonly folds: (FoldInput & { changed: boolean })[] = [];
  async upsertFiring(i: UpsertInput): Promise<{ inserted: boolean }> {
    const r = await this.inner.upsertFiring(i);
    this.upserts.push({ ...i, inserted: r.inserted });
    return r;
  }
  async resolve(i: ResolveInput): Promise<boolean> {
    const changed = await this.inner.resolve(i);
    this.resolves.push({ ...i, changed });
    return changed;
  }
  async setFold(i: FoldInput): Promise<boolean> {
    const changed = await this.inner.setFold(i);
    this.folds.push({ ...i, changed });
    return changed;
  }
  listFiring(): ReturnType<AlertRecordStore['listFiring']> {
    return this.inner.listFiring();
  }
  /** 바꾼 행 수(새로 넣음·풀기·접기 바뀜). 알림 표 트리거가 줄을 남기는 경우와 같다(data.md ops_alert_record.folded_under) */
  changes(): number {
    return this.upserts.filter((u) => u.inserted).length + this.resolves.filter((r) => r.changed).length + this.folds.filter((f) => f.changed).length;
  }
  writes(): number {
    return this.upserts.length + this.resolves.length + this.folds.filter((f) => f.changed).length;
  }
}

class Counter {
  n = 0;
  inc(): void {
    this.n++;
  }
}

/** 경보 목록 원천 대역: 정한 목록을 돌려주거나 fail이 있으면 던진다. 읽은 횟수를 센다 */
class FakeSource implements AlertmanagerSource {
  alerts: AlertmanagerListedAlert[] = [];
  fail: Error | null = null;
  calls = 0;
  async list(): Promise<readonly AlertmanagerListedAlert[]> {
    this.calls++;
    if (this.fail) throw this.fail;
    return this.alerts;
  }
}

type State = AlertmanagerListedAlert['status']['state'];
function listed(fingerprint: string, state: State, o: { inhibitedBy?: string[]; silencedBy?: string[]; labels?: Record<string, string>; annotations?: Record<string, string> } = {}): AlertmanagerListedAlert {
  return {
    fingerprint,
    startsAt: STARTS,
    labels: o.labels ?? { alertname: `OpsFive${fingerprint}`, severity: 'sev2', kind: 'flow', event_id: E, journey: 'payment_accept' },
    annotations: o.annotations ?? { summary: '동기화 시험', runbook_url: RUNBOOK, dashboard_url: DASHBOARD },
    status: { state, inhibitedBy: o.inhibitedBy ?? [], silencedBy: o.silencedBy ?? [] },
  };
}
const sev1 = (fp: string) => listed(fp, 'active', { labels: { alertname: `Budget${fp}`, severity: 'sev1', kind: 'slo', event_id: E, journey: 'payment_accept' } });

function harness() {
  let now = T0;
  const source = new FakeSource();
  const store = new RecordingStore();
  const runbookMissing = new Counter();
  const syncFailures = new Counter();
  const sync = new AlertmanagerSync({ source, store, links: LINKS, runbookMissing, syncFailures, now: () => now });
  const firing = async () =>
    [...(await store.listFiring())].map((r) => ({ alertId: r.alertId, ...(r.foldedUnder ? { foldedUnder: r.foldedUnder } : {}) })).sort((x, y) => x.alertId.localeCompare(y.alertId));
  return { source, store, runbookMissing, syncFailures, sync, firing, advance: (ms: number) => (now += ms), now: () => now };
}

describe('OPS-140-S5-Y1 한 틱의 접기·풀기', () => {
  test('OPS-140-S5-Y1 ① suppressed·inhibitedBy [B, A](둘 다 active)면 foldedUnder는 정렬 첫 active인 A다', async () => {
    const h = harness();
    h.source.alerts = [sev1(A), sev1(B), listed(C, 'suppressed', { inhibitedBy: [B, A] })];
    await h.sync.tick();
    expect(await h.firing()).toEqual([{ alertId: A }, { alertId: B }, { alertId: C, foldedUnder: A }]);
  });

  test('OPS-140-S5-Y1 ② A가 목록에 없고 B만 active면 B, 둘 다 없으면 정렬 첫 값 A다', async () => {
    const h = harness();
    h.source.alerts = [sev1(B), listed(C, 'suppressed', { inhibitedBy: [A, B] })];
    await h.sync.tick();
    expect((await h.firing()).find((r) => r.alertId === C)).toEqual({ alertId: C, foldedUnder: B });

    const none = harness();
    none.source.alerts = [listed(C, 'suppressed', { inhibitedBy: [B, A] })];
    await none.sync.tick();
    expect(await none.firing()).toEqual([{ alertId: C, foldedUnder: A }]);
  });

  test('OPS-140-S5-Y1 ③ 기록에 없던 억제 경보를 웹훅 없이 넣고 접으며, 런북 판정으로 지표도 오른다', async () => {
    const h = harness();
    h.source.alerts = [sev1(A), listed(C, 'suppressed', { inhibitedBy: [A], annotations: { summary: '런북 없는 억제 경보', dashboard_url: DASHBOARD } })];
    await h.sync.tick();
    expect(await h.firing()).toEqual([{ alertId: A }, { alertId: C, foldedUnder: A }]);
    const c = h.store.upserts.find((u) => u.alertId === C);
    expect(c).toMatchObject({ alertId: C, severity: 'SEV2', kind: 'flow', eventId: E, journey: 'payment_accept', title: '런북 없는 억제 경보', startsAtMs: Date.parse(STARTS), receivedAtMs: T0, inserted: true });
    // A는 런북·대시보드가 허용 주소라 오르지 않고, C만 한 번 오른다
    expect(h.runbookMissing.n).toBe(1);
  });

  test('OPS-140-S5-Y1 ④ 다음 틱에 active면 접기를 지우고, 침묵(silencedBy)만 있어도 지운다', async () => {
    const h = harness();
    h.source.alerts = [sev1(A), listed(C, 'suppressed', { inhibitedBy: [A] }), listed(D, 'suppressed', { inhibitedBy: [A] })];
    await h.sync.tick();
    expect(await h.firing()).toEqual([{ alertId: A }, { alertId: C, foldedUnder: A }, { alertId: D, foldedUnder: A }]);
    h.advance(ALERT_SYNC_INTERVAL_MS);
    h.source.alerts = [sev1(A), listed(C, 'active'), listed(D, 'suppressed', { silencedBy: ['5f1c2d3e-0000-4000-8000-000000000001'] })];
    await h.sync.tick();
    expect(await h.firing()).toEqual([{ alertId: A }, { alertId: C }, { alertId: D }]);
    // unprocessed도 접지 않는다
    const u = harness();
    u.source.alerts = [listed(C, 'unprocessed')];
    await u.sync.tick();
    expect(await u.firing()).toEqual([{ alertId: C }]);
  });

  test('OPS-140-S5-Y1 ⑤ FIRING 지문이 목록에서 1번 없으면 그대로, 연달아 2번 없으면 그 틱 시각으로 RESOLVED, 없다가 다시 보이면 센 값을 지운다', async () => {
    const h = harness();
    h.source.alerts = [listed(D, 'active')];
    await h.sync.tick();
    h.source.alerts = [];
    h.advance(ALERT_SYNC_INTERVAL_MS);
    await h.sync.tick();
    expect(await h.firing()).toEqual([{ alertId: D }]);
    expect(h.store.resolves.filter((r) => r.changed)).toEqual([]);
    h.advance(ALERT_SYNC_INTERVAL_MS);
    await h.sync.tick();
    expect(await h.firing()).toEqual([]);
    const resolved = h.store.resolves.filter((r) => r.changed);
    expect(resolved).toHaveLength(1);
    expect(resolved[0]).toMatchObject({ alertId: D, endsAtMs: T0 + 2 * ALERT_SYNC_INTERVAL_MS });

    // 있음 → 없음 → 있음 → 없음: 연달아 두 번이 아니라 그대로 걸려 있다
    const g = harness();
    for (const present of [true, false, true, false]) {
      g.source.alerts = present ? [listed(D, 'active')] : [];
      await g.sync.tick();
      g.advance(ALERT_SYNC_INTERVAL_MS);
    }
    expect(await g.firing()).toEqual([{ alertId: D }]);
  });

  test('OPS-140-S5-Y1 ⑥ 원천이 던지면 바뀐 행 0·실패 지표 +1이고 없어진 횟수도 그대로다(실패 뒤 한 번 없어도 RESOLVED가 아니다)', async () => {
    const h = harness();
    h.source.alerts = [sev1(A), listed(C, 'suppressed', { inhibitedBy: [A] }), listed(D, 'active')];
    await h.sync.tick();
    const before = { writes: h.store.writes(), firing: await h.firing() };
    // 읽기 실패(연결 거부): 아무것도 바꾸지 않는다
    h.source.fail = Object.assign(new Error('connect ECONNREFUSED 10.0.0.9:9093'), { code: 'ECONNREFUSED' });
    h.advance(ALERT_SYNC_INTERVAL_MS);
    await expect(h.sync.tick()).resolves.toBeUndefined();
    expect(h.syncFailures.n).toBe(1);
    expect(h.store.writes()).toBe(before.writes);
    expect(await h.firing()).toEqual(before.firing);
    // 성공한 읽기에서 D가 처음 없어졌다: 실패한 틱은 세지 않았으므로 아직 풀지 않는다
    h.source.fail = null;
    h.source.alerts = [sev1(A), listed(C, 'suppressed', { inhibitedBy: [A] })];
    h.advance(ALERT_SYNC_INTERVAL_MS);
    await h.sync.tick();
    expect((await h.firing()).map((r) => r.alertId)).toEqual([A, C, D]);
    h.advance(ALERT_SYNC_INTERVAL_MS);
    await h.sync.tick();
    expect((await h.firing()).map((r) => r.alertId)).toEqual([A, C]);
    expect(h.syncFailures.n).toBe(1);
  });

  test('OPS-140-S5-Y1 ⑦ 심각도가 sev1~sev3가 아닌 경보는 넣지 않는다', async () => {
    const h = harness();
    h.source.alerts = [
      listed(A, 'active', { labels: { alertname: 'Watchdog', severity: 'none', kind: 'control' } }),
      listed(B, 'active', { labels: { alertname: 'OpsApprovalPending', severity: 'none', kind: 'control' } }),
      listed(C, 'suppressed', { inhibitedBy: [D], labels: { alertname: 'OpsFiveNoSeverity', kind: 'flow' } }),
      listed(D, 'active', { labels: { alertname: 'OpsFiveWarning', severity: 'warning', kind: 'flow' } }),
    ];
    await h.sync.tick();
    expect(await h.firing()).toEqual([]);
    expect(h.store.upserts).toEqual([]);
  });

  test('OPS-140-S5-Y1 ⑧ 접기 값이 같은 setFold는 false라 알림 줄(바뀐 행)이 늘지 않는다', async () => {
    const h = harness();
    h.source.alerts = [sev1(A), listed(C, 'suppressed', { inhibitedBy: [A] })];
    await h.sync.tick();
    const afterFirst = h.store.changes();
    // 넣기 둘(A·C)과 C 접기 하나
    expect(afterFirst).toBe(3);
    h.advance(ALERT_SYNC_INTERVAL_MS);
    await h.sync.tick();
    expect(h.store.changes()).toBe(afterFirst);
    expect(h.store.folds.filter((f) => f.alertId === C && f.changed)).toEqual([{ alertId: C, foldedUnder: A, changed: true }]);
    expect(await h.store.inner.setFold({ alertId: C, foldedUnder: A })).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Y2 주기와 HTTP 원천
// ---------------------------------------------------------------------------

const servers: Server[] = [];
afterEach(async () => {
  vi.useRealTimers();
  for (const s of servers.splice(0)) {
    s.closeAllConnections();
    await new Promise<void>((r) => s.close(() => r()));
  }
});

/** 시험 안 Alertmanager API 흉내(경보 목록 하나). handler가 응답을 정한다 */
async function amServer(handler: (req: IncomingMessage, res: ServerResponse) => void): Promise<{ baseUrl: string; urls: string[] }> {
  const urls: string[] = [];
  // real-time: HttpAlertmanagerSource의 실제 HTTP 요청(주소·쿼리·시간 한도·5xx·JSON 틀림)은 듣는 서버로만 본다 OPS-140-S5-Y2
  const server = createServer((req, res) => {
    urls.push(req.url ?? '');
    handler(req, res);
  });
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, urls };
}
const json = (body: unknown, status = 200) => (_req: IncomingMessage, res: ServerResponse) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
};

/** 주석(//, 블록 주석)을 걷는다. 글 안의 //·/*는 남긴다(리뷰 FR-2: 주석만 있는 구현이 통과하지 않게) */
function withoutComments(src: string): string {
  let out = '';
  let quote: string | null = null;
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    const n = src[i + 1];
    if (quote !== null) {
      out += c;
      if (c === '\\') {
        out += n ?? '';
        i++;
      } else if (c === quote || (c === '\n' && quote !== '`')) quote = null;
      continue;
    }
    if (c === "'" || c === '"' || c === '`') {
      quote = c;
      out += c;
    } else if (c === '/' && n === '/') {
      while (i < src.length && src[i] !== '\n') i++;
      out += '\n';
    } else if (c === '/' && n === '*') {
      i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) {
        if (src[i] === '\n') out += '\n';
        i++;
      }
      i++;
    } else out += c;
  }
  return out;
}

/** 주석을 걷은 소스에 HttpAlertmanagerSource의 기본 시간 한도 5초가 코드로 있는지 본다(계획 §3.5 [가정]).
 *  `timeoutMs ?? 5_000`(5 * 1000 포함) 꼴, 또는 `timeoutMs ?? <이름>`이면서 같은 소스에 `<이름> = 5_000` 꼴을 받는다 */
function hasDefaultTimeout(code: string): boolean {
  if (!/class HttpAlertmanagerSource\b/.test(code)) return false;
  const five = String.raw`(?:5_?000|5\s*\*\s*1_?000)`;
  if (new RegExp(String.raw`timeoutMs\s*\?\?\s*${five}`).test(code)) return true;
  const named = /timeoutMs\s*\?\?\s*([A-Za-z_$][\w$]*)/.exec(code);
  return named !== null && new RegExp(String.raw`\b${named[1]}\s*=\s*${five}\b`).test(code);
}

describe('OPS-140-S5-Y2 주기와 HTTP 원천', () => {
  test('OPS-140-S5-Y2 ① start() 기본 주기: 29_999ms에는 읽지 않고 30_000ms에 한 번, 60_000ms에 두 번 읽는다', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    const h = harness();
    h.sync.start();
    try {
      await vi.advanceTimersByTimeAsync(29_999);
      expect(h.source.calls).toBe(0);
      await vi.advanceTimersByTimeAsync(1);
      expect(h.source.calls).toBe(1);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(h.source.calls).toBe(2);
    } finally {
      h.sync.stop();
    }
  });

  test('OPS-140-S5-Y2 ② stop() 뒤에는 읽지 않는다', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    const h = harness();
    h.sync.start(30_000);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(h.source.calls).toBe(1);
    h.sync.stop();
    await vi.advanceTimersByTimeAsync(300_000);
    expect(h.source.calls).toBe(1);
  });

  test('OPS-140-S5-Y2 ③ HttpAlertmanagerSource는 /api/v2/alerts를 쿼리 넷(active·silenced·inhibited·unprocessed) 참으로 읽고 목록을 그대로 돌려준다', async () => {
    const item = { fingerprint: C, startsAt: STARTS, labels: { alertname: 'X', severity: 'sev2' }, annotations: { summary: 's' }, status: { state: 'suppressed', inhibitedBy: [A], silencedBy: [] } };
    const am = await amServer(json([{ ...item, endsAt: '2026-12-08T05:10:00.000Z', updatedAt: '2026-12-08T05:00:00.000Z', generatorURL: 'http://p', receivers: [{ name: 'ops-svc' }] }]));
    const got = await new HttpAlertmanagerSource({ baseUrl: am.baseUrl }).list();
    expect(am.urls).toHaveLength(1);
    const u = new URL(am.urls[0]!, am.baseUrl);
    expect(u.pathname).toBe('/api/v2/alerts');
    expect(Object.fromEntries(['active', 'silenced', 'inhibited', 'unprocessed'].map((k) => [k, u.searchParams.get(k)]))).toEqual({ active: 'true', silenced: 'true', inhibited: 'true', unprocessed: 'true' });
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject(item);
  });

  test('OPS-140-S5-Y2 ④ 시간 한도: timeoutMs 300이면 100ms 뒤 답하는 서버는 성공, 답하지 않는 서버는 실패로 끝난다', async () => {
    const slow = await amServer((req, res) => {
      // fixed-wait: 한도 안에서 늦게 답하는 서버를 흉내 낸다(조건이 아니라 지연 자체가 시험 대상) OPS-140-S5-Y2
      setTimeout(() => json([])(req, res), 100);
    });
    await expect(new HttpAlertmanagerSource({ baseUrl: slow.baseUrl, timeoutMs: 300 }).list()).resolves.toEqual([]);
    const hang = await amServer(() => {
      // 답하지 않는다
    });
    await expect(new HttpAlertmanagerSource({ baseUrl: hang.baseUrl, timeoutMs: 300 }).list()).rejects.toThrow();
  });

  test('OPS-140-S5-Y2 ④-2 기본 시간 한도는 5초다(계획 §3.5 [가정], 주석을 걷은 소스로 본다)', () => {
    const dir = fileURLToPath(new URL('../src/modules/alerts/', import.meta.url));
    const files: string[] = [];
    const walk = (d: string) => {
      for (const n of readdirSync(d)) {
        const p = join(d, n);
        if (statSync(p).isDirectory()) walk(p);
        else if (p.endsWith('.ts')) files.push(p);
      }
    };
    walk(dir);
    expect(hasDefaultTimeout(withoutComments(files.map((f) => readFileSync(f, 'utf8')).join('\n')))).toBe(true);
    // 거짓 통과 막이(리뷰 FR-2): 주석에만 적어 둔 구현은 통과하지 않는다
    expect(hasDefaultTimeout(withoutComments('/** timeoutMs 기본 5_000 */\nclass HttpAlertmanagerSource {}'))).toBe(false);
  });

  test('OPS-140-S5-Y1 ⑥-2 HTTP 원천이 5xx·JSON 틀림·연결 거부면 그 틱은 바뀐 행 0·실패 지표 +1이다', async () => {
    const down = await amServer(json({ error: 'unavailable' }, 503));
    const broken = await amServer(json('[{"fingerprint":'));
    const closed = await amServer(json([]));
    const closedUrl = closed.baseUrl;
    const s = servers.pop()!;
    await new Promise<void>((r) => s.close(() => r()));
    for (const baseUrl of [down.baseUrl, broken.baseUrl, closedUrl]) {
      const store = new RecordingStore();
      await store.upsertFiring({ alertId: D, severity: 'SEV2', kind: 'flow', title: 'x', startsAtMs: Date.parse(STARTS), receivedAtMs: T0 });
      const writes = store.writes();
      const failures = new Counter();
      const sync = new AlertmanagerSync({ source: new HttpAlertmanagerSource({ baseUrl, timeoutMs: 2_000 }), store, links: LINKS, runbookMissing: new Counter(), syncFailures: failures, now: () => T0 });
      for (let i = 0; i < ALERT_ABSENT_POLLS_TO_RESOLVE + 1; i++) await sync.tick();
      expect(failures.n, baseUrl).toBe(ALERT_ABSENT_POLLS_TO_RESOLVE + 1);
      expect(store.writes(), baseUrl).toBe(writes);
      expect((await store.listFiring()).map((r) => r.alertId), baseUrl).toEqual([D]);
    }
  });
});

// ---------------------------------------------------------------------------
// Y3 조립
// ---------------------------------------------------------------------------

describe('OPS-140-S5-Y3 조립', () => {
  const deps = () => ({ store: new RecordingStore(), runbookMissing: new Counter(), syncFailures: new Counter(), now: () => T0 });
  const TOKEN = 's5-wiring-token-0b7e3c9a51d2f468';

  test('OPS-140-S5-Y3 ① URL이 없으면 sync는 null이고 경고 한 줄, local에서 토큰이 없으면 리스너는 열되 경고한다', () => {
    const w = alertmanagerFromEnv({ PEAKET_ENV: 'local' }, deps());
    expect(w.sync).toBeNull();
    expect(w.warnings.filter((x) => x.includes('PEAKET_ALERTMANAGER_URL'))).toHaveLength(1);
    expect(w.webhook).toEqual({ port: 8081, token: undefined, tokenRequired: false });
    expect(w.warnings.filter((x) => x.includes('PEAKET_ALERT_WEBHOOK_TOKEN'))).toHaveLength(1);
    expect(w.warnings).toHaveLength(2);
  });

  test('OPS-140-S5-Y3 ①-2 값이 다 있으면 동기화와 리스너를 만들고 경고가 없으며, 링크 호스트 쉼표 사이 공백·빈 칸을 걷는다', () => {
    const w = alertmanagerFromEnv(
      {
        PEAKET_ENV: 'ci',
        PEAKET_ALERTMANAGER_URL: 'http://alertmanager.observability.svc.cluster.local:9093',
        PEAKET_ALERT_WEBHOOK_TOKEN: TOKEN,
        PEAKET_ALERT_WEBHOOK_PORT: '18081',
        PEAKET_OPS_ALERT_LINK_HOSTS: ' runbook.ops.test , grafana.ops.test,, ',
        PEAKET_OPS_GRAFANA_URL: 'https://grafana.ops.test',
      },
      deps(),
    );
    expect(w.sync).toBeInstanceOf(AlertmanagerSync);
    expect(w.webhook).toEqual({ port: 18081, token: TOKEN, tokenRequired: false });
    expect([...w.links.hosts].sort()).toEqual(['grafana.ops.test', 'runbook.ops.test']);
    expect(w.links.grafanaBase).toBe('https://grafana.ops.test');
    expect(w.warnings).toEqual([]);
  });

  test('OPS-140-S5-Y3 ①-3 local·ci 밖에서는 토큰이 꼭 있어야 하고(tokenRequired), 경고 글에 토큰 값이 없다', () => {
    for (const env of ['staging', 'prod', 'demo']) {
      const missing = alertmanagerFromEnv({ PEAKET_ENV: env, PEAKET_ALERTMANAGER_URL: 'http://am:9093' }, deps());
      expect(missing.webhook, env).toEqual({ port: 8081, token: undefined, tokenRequired: true });
      const set = alertmanagerFromEnv({ PEAKET_ENV: env, PEAKET_ALERTMANAGER_URL: 'http://am:9093', PEAKET_ALERT_WEBHOOK_TOKEN: TOKEN }, deps());
      expect(set.webhook, env).toEqual({ port: 8081, token: TOKEN, tokenRequired: true });
      expect(set.warnings.join('\n')).not.toContain(TOKEN);
    }
  });

  test('OPS-140-S5-Y3 ② main.ts가 PromAlertSignals를 서비스 레지스트리에 붙이고 그 두 지표를 alertmanagerFromEnv에 넘기며 경고를 남기고 리스너를 열고 30초 주기로 시작·SIGTERM에 닫는다', () => {
    const code = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8')
      .split('\n')
      .filter((l) => !l.trimStart().startsWith('//'))
      .join('\n');
    const alertsImport = /import\s*\{([^}]*)\}\s*from\s*'\.\/modules\/alerts\/index\.js'/.exec(code);
    expect(alertsImport, 'alerts 공개 면 가져오기').not.toBeNull();
    expect(alertsImport![1]).toMatch(/\balertmanagerFromEnv\b/);
    expect(alertsImport![1]).toMatch(/\bPromAlertSignals\b/);
    const serviceAt = code.indexOf('const service = await createService(');
    expect(serviceAt).toBeGreaterThan(-1);
    // 지표 어댑터: 서비스를 만든 뒤 그 레지스트리에 붙인다(앞이면 시작할 때 TDZ 오류). 시험 대역이 아니라 같은 어댑터다
    const signalsDecl = /const (\w+) = new PromAlertSignals\(\)/.exec(code);
    expect(signalsDecl, 'new PromAlertSignals() 선언').not.toBeNull();
    const signals = signalsDecl![1]!;
    const registerAt = code.indexOf(`${signals}.register(service.metrics.registry)`);
    expect(registerAt, `${signals}.register(service.metrics.registry)`).toBeGreaterThan(-1);
    expect(registerAt).toBeGreaterThan(serviceAt);
    // 조립: 프로세스 환경 값과 그 어댑터의 두 포트로 부른다
    const wiringDecl = /const (\w+) = alertmanagerFromEnv\(process\.env,([^;]*);/.exec(code);
    expect(wiringDecl, 'alertmanagerFromEnv(process.env, …) 선언').not.toBeNull();
    const wiring = wiringDecl![1]!;
    const deps = wiringDecl![2]!;
    expect(deps).toMatch(new RegExp(`\\brunbookMissing:\\s*${signals}\\.runbookMissing\\b`));
    expect(deps).toMatch(new RegExp(`\\bsyncFailures:\\s*${signals}\\.syncFailures\\b`));
    // 경고 한 줄씩 시작 로그에
    expect(code).toMatch(new RegExp(`for \\(const (\\w+) of ${wiring}\\.warnings\\) service\\.logger\\.warn\\([^;]*\\b\\1\\b`));
    // 30초 주기(ALERT_SYNC_INTERVAL_MS)로 시작
    expect(code).toMatch(new RegExp(`${wiring}\\.sync\\??\\.start\\((30_000|ALERT_SYNC_INTERVAL_MS)\\)`));
    // 리스너는 서비스를 만든 뒤 연다
    const listenerDecl = /(\w+) = [^;]*startAlertWebhookListener\(/.exec(code.slice(serviceAt));
    expect(listenerDecl, '서비스를 만든 뒤 startAlertWebhookListener(…)').not.toBeNull();
    const listener = listenerDecl![1]!;
    // SIGTERM에 동기화를 멈추고 리스너를 닫는다
    const sigtermAt = code.indexOf("process.once('SIGTERM'");
    expect(sigtermAt).toBeGreaterThan(-1);
    const onTerm = code.slice(sigtermAt);
    expect(onTerm).toMatch(new RegExp(`${wiring}\\.sync\\??\\.stop\\(\\)`));
    expect(onTerm).toMatch(new RegExp(`\\b${listener}\\??\\.close\\(\\)`));
  });

  test('OPS-140-S5-Y3 ③ 주기 30_000ms·연달아 없어짐 2번·웹훅 경로는 계획 §3.4·§3.5의 값이다', () => {
    expect(ALERT_SYNC_INTERVAL_MS).toBe(30_000);
    expect(ALERT_ABSENT_POLLS_TO_RESOLVE).toBe(2);
    expect(ALERT_WEBHOOK_PATH).toBe('/internal/v1/alertmanager/webhook');
  });

  test('OPS-140-S5-Y3 ④ PromAlertSignals를 레지스트리에 붙이면 두 지표가 이름 그대로 라벨 없이 0으로 시작하고 inc() 뒤 1이 된다', async () => {
    const registry = new PlatformMetrics('ops-svc').registry;
    const signals = new PromAlertSignals();
    signals.register(registry);
    const before = (await registry.metrics()).split('\n');
    expect(before).toContain('# TYPE ops_alert_runbook_missing counter');
    expect(before).toContain('# TYPE ops_alertmanager_sync_failures counter');
    // 라벨이 없어야 한다(`이름 0` 꼴, `이름{...} 0` 아님). 시작 때 0으로 나와야 R1 (b)의 0에서 시작하는 증가를 셀 수 있다
    expect(before).toContain('ops_alert_runbook_missing_total 0');
    expect(before).toContain('ops_alertmanager_sync_failures_total 0');

    signals.runbookMissing.inc();
    signals.syncFailures.inc();

    const after = (await registry.metrics()).split('\n');
    expect(after).toContain('ops_alert_runbook_missing_total 1');
    expect(after).toContain('ops_alertmanager_sync_failures_total 1');
    expect(validateMetricRegistry(registry)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// CIFIXF5 ② 웹훅 리스너를 여는가(고정 포트 8081이 단위 시험에서 겹치는 결함)
// ---------------------------------------------------------------------------
// 정본: ADR-0447 결정 1~3, docs/review/plans/FIX-f0111s5-ci-2026-12-09.md §3.3·§4.2.
// local·ci에서 PORT·TOKEN·ALERTMANAGER_URL이 모두 없으면 리스너를 열지 않고(false), 하나라도 있으면 연다.
// staging·prod·demo와 PEAKET_ENV 없음(prod 기본)은 값이 없어도 연다. webhook 계약(port·token·tokenRequired)은 Y3 ① 그대로다.
describe('CIFIXF5 웹훅 리스너 열기 판정', () => {
  // 값은 글자 그대로 두지 않고 조각을 잇는다(시험 자료에 비밀 꼴 글자를 쓰지 않는다)
  const HOOK_TOKEN = ['s5-hook-', 'fixture-9a'].join('');
  const deps = () => ({ store: new RecordingStore(), runbookMissing: new Counter(), syncFailures: new Counter(), now: () => T0 });
  const wiring = (env: Record<string, string | undefined>) => alertmanagerFromEnv(env, deps());

  test('CIFIXF5 ② ㉮ local·ci에 PORT·TOKEN·URL이 모두 없으면 리스너를 열지 않는다', () => {
    for (const env of ['local', 'ci']) {
      const w = wiring({ PEAKET_ENV: env });
      expect(w.webhookListen, env).toBe(false);
      expect(w.webhook, env).toEqual({ port: 8081, token: undefined, tokenRequired: false });
    }
  });

  test('CIFIXF5 ② ㉯ local·ci라도 PORT·TOKEN·URL 가운데 하나만 있으면 연다', () => {
    const cases = [
      ['PEAKET_ALERT_WEBHOOK_PORT', '18081'],
      ['PEAKET_ALERT_WEBHOOK_TOKEN', HOOK_TOKEN],
      ['PEAKET_ALERTMANAGER_URL', 'http://alertmanager.observability.svc.cluster.local:9093'],
    ] as const;
    for (const env of ['local', 'ci']) {
      for (const [name, value] of cases) {
        expect(wiring({ PEAKET_ENV: env, [name]: value }).webhookListen, `${env}·${name}`).toBe(true);
      }
    }
  });

  test('CIFIXF5 ② ㉰ staging·prod·demo와 PEAKET_ENV가 없으면 값이 없어도 연다', () => {
    for (const env of ['staging', 'prod', 'demo'] as const) {
      expect(wiring({ PEAKET_ENV: env }).webhookListen, env).toBe(true);
    }
    expect(wiring({}).webhookListen, 'PEAKET_ENV 없음(prod 기본)').toBe(true);
  });

  test('CIFIXF5 ② ㉱ 같은 입력에서 webhook 계약은 Y3 ① 그대로다(port·token·tokenRequired)', () => {
    const cases: [string, Record<string, string | undefined>, { port: number; token: string | undefined; tokenRequired: boolean }][] = [
      ['local·값 없음', { PEAKET_ENV: 'local' }, { port: 8081, token: undefined, tokenRequired: false }],
      ['ci·값 없음', { PEAKET_ENV: 'ci' }, { port: 8081, token: undefined, tokenRequired: false }],
      ['local·PORT', { PEAKET_ENV: 'local', PEAKET_ALERT_WEBHOOK_PORT: '18081' }, { port: 18081, token: undefined, tokenRequired: false }],
      ['ci·TOKEN', { PEAKET_ENV: 'ci', PEAKET_ALERT_WEBHOOK_TOKEN: HOOK_TOKEN }, { port: 8081, token: HOOK_TOKEN, tokenRequired: false }],
      ['staging·값 없음', { PEAKET_ENV: 'staging' }, { port: 8081, token: undefined, tokenRequired: true }],
      ['PEAKET_ENV 없음', {}, { port: 8081, token: undefined, tokenRequired: true }],
    ];
    for (const [name, env, webhook] of cases) expect(wiring(env).webhook, name).toEqual(webhook);
  });
});
