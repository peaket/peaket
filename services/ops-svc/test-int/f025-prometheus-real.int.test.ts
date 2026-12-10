// F025-PROM ⑫⑬ C-T54: 적용 확인의 Prometheus 질의 어댑터(PrometheusSettingsProbe)를 실제 Prometheus와 짝지어 본다
// (F-02-5-close OPS-300, 계획 docs/review/plans/F-02-5-close.md '판정 항목별 시험'·'감독에게' 1, 감독 결정 D-1·D-2).
// - 실제 Prometheus: 로컬 관측 무대와 같은 이미지·태그·다이제스트를 deploy/local/observability.yaml에서 읽어 쓴다(옮겨 적지 않는다).
// - 긁기 규칙: 같은 파일 ConfigMap prometheus-config의 prometheus.yml에서 job_name: pods 작업의 relabel_configs를 글 그대로 가져온다.
//   그 작업은 쿠버네티스 파드 탐색(role: pod)이라, 시험은 호스트의 지표 서버를 정적 대상으로 두고 파드 탐색이 주는 메타 라벨
//   (__meta_kubernetes_pod_*·__meta_kubernetes_namespace)을 대상 라벨로 준다. 그래서 up이 받는 대상 라벨은 운영과 같은 규칙으로 정해진다
//   (namespace·pod·app·component, service 없음). 무대·시험이 service 라벨을 더해 결함을 덮지 못한다(틀린 구현 표본 M2).
// - 받는 쪽 파드: 공용 서버 패키지의 실제 지표(PlatformMetrics 레지스트리 + ControlSyncMetrics)와 실제 설정 저장(SettingsStore)을
//   호스트 HTTP 서버로 /metrics에 낸다. 파드 A(purchase-svc)는 그 키의 판을 적용했고, 파드 B(purchase-svc)는 다른 키만 적용했으며,
//   파드 C(payment-svc)는 다른 서비스다(서비스로 고르지 않는 질의를 잡는다).
// - 기다림은 조건 다시 보기뿐이다(Prometheus 준비, 대상 셋의 up, 판 지표, 파드 B의 up 0). 프로브는 조건이 선 뒤 한 번 부른다.
// 정본: ADR-0365 결정 10·15(즉시 질의 둘, pod 라벨로 잇기), docs/observability.md 373행(up{app="<서비스>"}), control-tower §5 '설정형 명령의 적용 확인'.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ControlSyncMetrics, PlatformMetrics, SettingsStore, systemClock, type SettingChanged } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { PrometheusSettingsProbe } from '../src/modules/commands/index.js';

const OBSERVABILITY_FILE = fileURLToPath(new URL('../../../deploy/local/observability.yaml', import.meta.url));
const SERVICE = 'purchase-svc';
const OTHER_SERVICE = 'payment-svc';
const KEY = 'PLATFORM:LOG_LEVEL:purchase-svc';
const OTHER_KEY = 'PLATFORM:FEATURE_FLAG:reviews';
/** 판(occurredAt 밀리초). 시험 값 */
const V = 1_764_812_345_678;
const NAMESPACE = 'f025-prom';
const POD_A = 'purchase-svc-f025-a';
const POD_B = 'purchase-svc-f025-b';
const POD_C = 'payment-svc-f025-c';

const docker = (args: string[]) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 300_000 }).trim();
const indentOf = (line: string) => line.length - line.trimStart().length;

// ── 저장소 파일에서 이미지와 긁기 규칙 읽기 ─────────────────────────────────────────────

/** observability.yaml의 Prometheus 이미지(태그와 다이제스트 그대로) */
function prometheusImageOf(text: string): string {
  const m = /^\s*image:\s*(prom\/prometheus:[^\s@]+@sha256:[0-9a-f]{64})\s*$/m.exec(text);
  if (!m) throw new Error(`${OBSERVABILITY_FILE}에 prom/prometheus:<태그>@sha256:<다이제스트> 이미지 줄이 없다`);
  return m[1]!;
}

/** ConfigMap prometheus-config의 prometheus.yml 글(블록 들여쓰기를 걷은 그대로) */
function embeddedPrometheusYml(text: string): string[] {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) => /^\s+prometheus\.yml:\s*\|\s*$/.test(l));
  if (start < 0) throw new Error(`${OBSERVABILITY_FILE}에 prometheus.yml: | 블록이 없다`);
  const keyIndent = indentOf(lines[start]!);
  const body: string[] = [];
  for (const l of lines.slice(start + 1)) {
    if (l.trim() !== '' && indentOf(l) <= keyIndent) break;
    body.push(l);
  }
  const blockIndent = Math.min(...body.filter((l) => l.trim() !== '').map(indentOf));
  return body.map((l) => l.slice(blockIndent));
}

/** prometheus.yml에서 job_name 작업의 몸통 줄(작업의 '- ' 줄 다음부터 같은 깊이의 다음 항목 전까지) */
function jobBody(yml: string[], jobName: string): string[] {
  const at = yml.findIndex((l) => new RegExp(`^\\s*- job_name:\\s*${jobName}\\s*$`).test(l));
  if (at < 0) throw new Error(`prometheus.yml에 job_name: ${jobName} 작업이 없다`);
  const dashIndent = indentOf(yml[at]!);
  const body: string[] = [];
  for (const l of yml.slice(at + 1)) {
    if (l.trim() !== '' && indentOf(l) <= dashIndent) break;
    body.push(l);
  }
  return body;
}

/** 작업 몸통에서 한 칸(예: relabel_configs)의 하위 줄을, 그 칸 깊이를 0으로 맞춰 준다 */
function sectionOf(body: string[], key: string): string[] {
  const at = body.findIndex((l) => new RegExp(`^\\s*${key}:\\s*$`).test(l));
  if (at < 0) throw new Error(`작업에 ${key}: 칸이 없다`);
  const keyIndent = indentOf(body[at]!);
  const out: string[] = [];
  for (const l of body.slice(at + 1)) {
    if (l.trim() !== '' && indentOf(l) <= keyIndent) break;
    out.push(l.trim() === '' ? '' : l.slice(keyIndent));
  }
  return out;
}

// ── 받는 쪽 파드(실제 지표 레지스트리를 호스트 HTTP로 낸다) ─────────────────────────────────

interface PodTarget {
  pod: string;
  app: string;
  port: number;
  server: Server;
}

const setting = (key: string, occurredAt: number): SettingChanged => ({
  commandId: randomUUID(),
  key,
  scope: 'PLATFORM',
  value: key === 'LOG_LEVEL' ? { level: 'DEBUG' } : { enabled: false },
  expiresAt: null,
  actor: 'f025-prom-real',
  occurredAt,
  eventKey: randomUUID(),
});

/** 서비스 파드 하나의 관리 포트 흉내: 실제 PlatformMetrics 레지스트리와 실제 SettingsStore가 적용한 판 지표를 /metrics로 낸다 */
async function startPod(pod: string, app: string, applied: [string, SettingChanged][]): Promise<PodTarget> {
  const metrics = new PlatformMetrics(app);
  const settings = new SettingsStore(systemClock, new ControlSyncMetrics(metrics.registry, app));
  for (const [key, s] of applied) expect(settings.apply(key, s), `${pod}가 ${key}를 적용`).toBe(true);
  const server = createServer((req, res) => {
    if (req.method !== 'GET' || (req.url ?? '').split('?')[0] !== '/metrics') {
      res.writeHead(404).end();
      return;
    }
    void metrics.registry.metrics().then(
      (text) => {
        res.writeHead(200, { 'content-type': metrics.registry.contentType });
        res.end(text);
      },
      (err: unknown) => {
        res.writeHead(500).end(String(err));
      },
    );
  });
  // 컨테이너가 host.docker.internal로 긁는다(packages/platform test-int/prometheus-exemplars와 같은 꼴)
  await new Promise<void>((resolve) => server.listen(0, '0.0.0.0', resolve));
  const a = server.address();
  const port = typeof a === 'object' && a ? a.port : 0;
  expect(port).toBeGreaterThan(0);
  return { pod, app, port, server };
}

async function closePod(t: PodTarget | undefined): Promise<void> {
  if (!t?.server.listening) return;
  t.server.closeAllConnections();
  await new Promise<void>((resolve) => t.server.close(() => resolve()));
}

/** 파드 탐색(role: pod)이 그 파드에 주는 메타 라벨(긁기 규칙 relabel_configs가 읽는 값) */
const metaLabelsOf = (t: PodTarget): Record<string, string> => ({
  __meta_kubernetes_pod_annotation_prometheus_io_scrape: 'true',
  __meta_kubernetes_pod_phase: 'Running',
  __meta_kubernetes_pod_annotation_prometheus_io_path: '/metrics',
  __meta_kubernetes_pod_annotation_prometheus_io_port: String(t.port),
  __meta_kubernetes_namespace: NAMESPACE,
  __meta_kubernetes_pod_name: t.pod,
  __meta_kubernetes_pod_label_app_kubernetes_io_name: t.app,
  __meta_kubernetes_pod_label_app_kubernetes_io_component: 'api',
});

// ── 실제 Prometheus 컨테이너 ───────────────────────────────────────────────────────

interface Vector {
  status: string;
  data?: { resultType?: string; result?: { metric: Record<string, string>; value: [number, string] }[] };
}

let image = '';
let relabel: string[] = [];
let containerId: string | undefined;
let promUrl = '';
let podA: PodTarget | undefined;
let podB: PodTarget | undefined;
let podC: PodTarget | undefined;

async function query(q: string): Promise<{ metric: Record<string, string>; value: [number, string] }[]> {
  const r = await fetch(`${promUrl}/api/v1/query?query=${encodeURIComponent(q)}`);
  const body = (await r.json()) as Vector;
  if (r.status !== 200 || body.status !== 'success') throw new Error(`Prometheus 질의 실패 ${r.status}: ${JSON.stringify(body)}`);
  return body.data?.result ?? [];
}

/** 조건이 참이 될 때까지 다시 본다(고정 대기가 아니라 다시 보기 간격) */
async function until<T>(what: string, ms: number, read: () => Promise<T>, ok: (v: T) => boolean): Promise<T> {
  const deadline = Date.now() + ms;
  let last: T | undefined;
  let lastErr: unknown;
  for (;;) {
    try {
      last = await read();
      if (ok(last)) return last;
    } catch (err) {
      lastErr = err;
    }
    if (Date.now() > deadline) throw new Error(`기다림 초과: ${what}(마지막 값 ${JSON.stringify(last)}${lastErr ? `, 마지막 오류 ${String(lastErr)}` : ''})`);
    await new Promise((r) => setTimeout(r, 250));
  }
}

function prometheusConfig(targets: PodTarget[]): string {
  const yamlString = (v: string) => JSON.stringify(v);
  const lines = [
    'global:',
    '  scrape_interval: 1s',
    '  evaluation_interval: 1s',
    'scrape_configs:',
    '  - job_name: pods',
    '    scrape_interval: 1s',
    '    static_configs:',
    ...targets.flatMap((t) => [
      `      - targets: [${yamlString(`host.docker.internal:${t.port}`)}]`,
      '        labels:',
      ...Object.entries(metaLabelsOf(t)).map(([k, v]) => `          ${k}: ${yamlString(v)}`),
    ]),
    '    relabel_configs:',
    // observability.yaml pods 작업의 relabel_configs 그대로(칸 깊이 4칸 아래로)
    ...relabel.map((l) => (l === '' ? '' : `    ${l}`)),
  ];
  return `${lines.join('\n')}\n`;
}

beforeAll(async () => {
  const text = readFileSync(OBSERVABILITY_FILE, 'utf8');
  image = prometheusImageOf(text);
  const yml = embeddedPrometheusYml(text);
  const body = jobBody(yml, 'pods');
  // 그 작업은 파드 탐색이다: 아래 정적 대상의 메타 라벨이 탐색 결과를 대신한다
  expect(sectionOf(body, 'kubernetes_sd_configs').map((l) => l.trim())).toContain('- role: pod');
  relabel = sectionOf(body, 'relabel_configs');
  expect(relabel.filter((l) => /^\s*- /.test(l)).length, 'pods 작업 relabel_configs 항목 수').toBeGreaterThan(0);

  [podA, podB, podC] = await Promise.all([
    startPod(POD_A, SERVICE, [[KEY, setting('LOG_LEVEL', V)]]),
    // 파드 B는 그 키를 받지 못했고 다른 키의 판만 있다(키로 고르지 않는 질의를 잡는다)
    startPod(POD_B, SERVICE, [[OTHER_KEY, setting('FEATURE_FLAG', V + 5)]]),
    startPod(POD_C, OTHER_SERVICE, [[KEY, setting('LOG_LEVEL', V)]]),
  ]);

  const dir = mkdtempSync(join(tmpdir(), 'ops-f025-prom-'));
  const file = join(dir, 'prometheus.yml');
  writeFileSync(file, prometheusConfig([podA, podB, podC]));
  const prefix = process.env.PEAKET_TEST_CONTAINER_PREFIX;
  const name = prefix ? `${prefix}f025-prom-${Math.random().toString(36).slice(2, 8)}` : undefined;
  try {
    containerId = docker([
      'create',
      ...(name ? ['--name', name] : []),
      '-p',
      '127.0.0.1::9090',
      '--add-host=host.docker.internal:host-gateway',
      image,
      '--config.file=/etc/prometheus/prometheus.yml',
      '--storage.tsdb.path=/prometheus',
    ]);
    docker(['cp', file, `${containerId}:/etc/prometheus/prometheus.yml`]);
    docker(['start', containerId]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  const mapped = docker(['port', containerId, '9090/tcp']).split('\n')[0]!;
  promUrl = `http://127.0.0.1:${mapped.slice(mapped.lastIndexOf(':') + 1)}`;
  await until('Prometheus 준비', 120_000, async () => (await fetch(`${promUrl}/-/ready`)).status, (s) => s === 200);
  // 대상 셋을 모두 긁었다(up 1)
  await until(
    '대상 셋의 up = 1',
    90_000,
    () => query('up{job="pods"}'),
    (rows) => rows.length === 3 && rows.every((r) => r.value[1] === '1'),
  );
  await until('파드 A·C의 판 지표', 60_000, () => query(`control_settings_applied_version{key="${KEY}"}`), (rows) => rows.length === 2);
}, 240_000);

afterAll(async () => {
  if (containerId) {
    try {
      docker(['rm', '-f', '-v', containerId]);
    } catch {
      // 이미 없다
    }
  }
  await Promise.all([closePod(podA), closePod(podB), closePod(podC)]);
});

describe('F025-PROM 실제 Prometheus와 질의 어댑터의 짝(C-T54, ADR-0365 결정 15)', () => {
  test('F025-PROM ⑫ C-T54 저장소 긁기 규칙(pods 작업)을 쓴 실제 Prometheus에서 probe가 그 서비스의 준비된 파드 둘을 pod 라벨로 잇고, 판을 낸 파드 A만 판이 있다', async () => {
    // 긁기 규칙이 up에 붙인 대상 라벨: app·pod·namespace는 있고 service는 없다(이 시험 무대가 결함을 덮지 않았다)
    const up = await query('up{job="pods"}');
    const labels = up.map((r) => ({ pod: r.metric.pod, app: r.metric.app, namespace: r.metric.namespace, hasService: 'service' in r.metric })).sort((a, b) => String(a.pod).localeCompare(String(b.pod)));
    expect(labels).toEqual([
      { pod: POD_C, app: OTHER_SERVICE, namespace: NAMESPACE, hasService: false },
      { pod: POD_A, app: SERVICE, namespace: NAMESPACE, hasService: false },
      { pod: POD_B, app: SERVICE, namespace: NAMESPACE, hasService: false },
    ]);

    const probe = new PrometheusSettingsProbe({ url: promUrl });
    const r = await probe.probe({ service: SERVICE, messageKey: KEY, version: V });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    if (!r.ok) throw new Error(`ok가 아니다: ${r.reason}`);
    const pods = [...r.pods].sort((a, b) => a.pod.localeCompare(b.pod));
    // 파드 B는 다른 키의 판만 있어 판 없음, 다른 서비스의 파드 C는 빠진다
    expect(pods).toEqual([{ pod: POD_A, version: V }, { pod: POD_B }]);
    expect(pods[1]!.version).toBeUndefined();
  }, 60_000);

  test('F025-PROM ⑬ C-T54 파드 B의 지표 서버를 닫아 up이 0이 되면 다음 probe에서 B가 빠지고 A만 남는다', async () => {
    await closePod(podB);
    await until(`${POD_B}의 up = 0`, 60_000, () => query(`up{pod="${POD_B}"}`), (rows) => rows.length === 1 && rows[0]!.value[1] === '0');
    // 장애가 실제로 있었다: 파드 A는 여전히 up 1이다
    expect((await query(`up{pod="${POD_A}"}`)).map((x) => x.value[1])).toEqual(['1']);

    const r = await new PrometheusSettingsProbe({ url: promUrl }).probe({ service: SERVICE, messageKey: KEY, version: V });
    expect(r).toEqual({ ok: true, pods: [{ pod: POD_A, version: V }] });
  }, 90_000);
});
