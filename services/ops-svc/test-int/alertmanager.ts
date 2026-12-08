// ops-svc 통합 시험의 Alertmanager 도우미(F-01-11-s5 계획 §4.2 끝 줄, §7 8 감독 확정: packages/platform/test-int/alertmanager.ts를 상대 경로로 가져오지 않고 ops-svc 안에 둔다).
// 설정은 저장소 원천을 그대로 쓴다: deploy/platform/observability/alertmanager/alertmanager.yaml과 templates/peaket.tmpl.
// 이미지는 배포 값 파일(alertmanager/values.yaml의 image.repository·image.tag, 판과 다이제스트)에서 읽는다.
// 비밀 파일 아홉(docs/observability.md §5 '경보 보내는 길'·'콘솔이 경보를 받는 길')에는 시험 안 가짜 수신기 주소와 시험 토큰을 넣는다.
// ops-svc 받는 곳(ops-svc-webhook-url·ops-svc-webhook-token)은 시험이 연 ops-svc 경보 웹훅 리스너를 가리킨다. 바깥 계정은 쓰지 않는다.
// 컨테이너에서 시험 프로세스로는 host.docker.internal(--add-host host-gateway)로 닿는다. Linux(CI)는 다리 주소로 오므로 0.0.0.0에, Docker Desktop은 127.0.0.1에 묶는다
// (packages/platform/test-int/alertmanager.ts와 같은 판단). 파일은 docker create → docker cp → docker start로 넣고, 정리는 띄운 컨테이너 ID만 지운다.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const REPO = new URL('../../../', import.meta.url);
const AM_DIR = 'deploy/platform/observability/alertmanager';
const readRepo = (rel: string): string => readFileSync(new URL(rel, REPO), 'utf8');

/** 배포 값 파일의 image.repository:image.tag(판@다이제스트). 못 읽으면 던진다 */
export function alertmanagerImage(): string {
  const text = readRepo(`${AM_DIR}/values.yaml`);
  const block = /^image:\s*\n((?:[ \t]+.*\n)+)/m.exec(text);
  if (!block) throw new Error(`${AM_DIR}/values.yaml에 image 덩어리가 없다`);
  const repo = /^\s+repository:\s*(\S+)\s*$/m.exec(block[1]!)?.[1];
  const tag = /^\s+tag:\s*(\S+)\s*$/m.exec(block[1]!)?.[1];
  if (!repo || !tag || !/^v[\d.]+@sha256:[0-9a-f]{64}$/.test(tag)) throw new Error(`${AM_DIR}/values.yaml의 image가 판@다이제스트로 고정되지 않았다: ${repo}:${tag}`);
  return `${repo}:${tag}`;
}

/** ops-svc 밖의 받는 곳 다섯(docs/observability.md §5 '경보 보내는 길' 받는 곳 여섯 가운데 ops-svc를 뺀 것) */
export const OTHER_RECEIVERS = ['irm-oncall', 'slack-ops', 'github-issues', 'deadman', 'evidence-collector'] as const;
export type OtherReceiver = (typeof OTHER_RECEIVERS)[number];

/** 받는 곳이 컨테이너 안에서 닿는 시험 프로세스 주소의 호스트 */
export const CONTAINER_HOST = 'host.docker.internal';
/** 시험 프로세스의 리스너를 묶을 주소 */
export const BIND = process.platform === 'linux' ? '0.0.0.0' : '127.0.0.1';

export interface FakeReceiver {
  name: OtherReceiver;
  containerUrl: string;
  /** 받은 몸 원문 */
  received: string[];
  close(): Promise<void>;
}

async function startReceiver(name: OtherReceiver): Promise<FakeReceiver> {
  const received: string[] = [];
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      received.push(Buffer.concat(chunks).toString('utf8'));
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('ok');
    });
  });
  await new Promise<void>((r) => server.listen(0, BIND, r));
  return {
    name,
    containerUrl: `http://${CONTAINER_HOST}:${(server.address() as AddressInfo).port}/${name}`,
    received,
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

export type OtherReceivers = Record<OtherReceiver, FakeReceiver>;
export async function startOtherReceivers(): Promise<OtherReceivers> {
  const out = {} as OtherReceivers;
  for (const n of OTHER_RECEIVERS) out[n] = await startReceiver(n);
  return out;
}
export async function closeReceivers(r: Partial<OtherReceivers> | undefined): Promise<void> {
  for (const x of Object.values(r ?? {})) await x?.close();
}

/** 비밀 파일 아홉: 다섯 받는 곳의 일곱 파일 + ops-svc 둘 */
export function secretsFor(r: OtherReceivers, opsSvc: { url: string; token: string }): Record<string, string> {
  return {
    'irm-oncall-url': r['irm-oncall'].containerUrl,
    'slack-ops-url': r['slack-ops'].containerUrl,
    'alert-issue-relay-url': r['github-issues'].containerUrl,
    'alert-issue-relay-token': 's5-relay-token-1d7f3b9e',
    'healthchecks-ping-url': r.deadman.containerUrl,
    'evidence-collector-url': r['evidence-collector'].containerUrl,
    'evidence-collector-token': 's5-evidence-token-8c2a6e4f',
    'ops-svc-webhook-url': opsSvc.url,
    'ops-svc-webhook-token': opsSvc.token,
  };
}

const docker = (args: string[]) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 300_000 }).trim();

export interface Alertmanager {
  id: string;
  url: string;
  logs(): string;
  stop(): void;
}

/** 조건이 참이 될 때까지 다시 읽는다(고정 대기 없음, 상한 ms). 넘으면 마지막 값과 Alertmanager 로그를 붙여 던진다 */
export async function until<T>(what: string, ms: number, read: () => Promise<T>, ok: (v: T) => boolean, am?: Alertmanager): Promise<T> {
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
    if (Date.now() > deadline) {
      throw new Error(`${what}: ${ms}ms 안에 되지 않았다. 마지막 값 ${JSON.stringify(last)} ${lastErr ? String(lastErr) : ''}\n${am?.logs() ?? ''}`);
    }
    await new Promise((r) => setTimeout(r, 250));
  }
}

/** 저장소 설정으로 Alertmanager를 띄운다(HTTP 9093). 설정 원천이 없으면 던진다 */
export async function startAlertmanager(o: { secrets: Record<string, string> }): Promise<Alertmanager> {
  const config = readRepo(`${AM_DIR}/alertmanager.yaml`);
  const template = readRepo(`${AM_DIR}/templates/peaket.tmpl`);
  const prefix = process.env.PEAKET_TEST_CONTAINER_PREFIX;
  const id = docker([
    'create',
    ...(prefix ? ['--name', `${prefix}am-${Math.random().toString(36).slice(2, 8)}`] : []),
    '--add-host=host.docker.internal:host-gateway',
    '-p',
    '127.0.0.1::9093',
    alertmanagerImage(),
    '--config.file=/etc/alertmanager/alertmanager.yml',
    '--storage.path=/alertmanager',
    '--cluster.listen-address=',
  ]);
  const stop = () => {
    try {
      docker(['rm', '-f', '-v', id]);
    } catch {
      // 이미 없다
    }
  };
  try {
    const dir = mkdtempSync(join(tmpdir(), 'peaket-ops-am-it-'));
    try {
      writeFileSync(join(dir, 'alertmanager.yml'), config);
      mkdirSync(join(dir, 'templates'));
      writeFileSync(join(dir, 'templates', 'peaket.tmpl'), template);
      mkdirSync(join(dir, 'secrets'));
      for (const [name, value] of Object.entries(o.secrets)) writeFileSync(join(dir, 'secrets', name), value);
      docker(['cp', join(dir, 'alertmanager.yml'), `${id}:/etc/alertmanager/alertmanager.yml`]);
      docker(['cp', join(dir, 'templates'), `${id}:/etc/alertmanager/templates`]);
      docker(['cp', join(dir, 'secrets'), `${id}:/etc/alertmanager/secrets`]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    docker(['start', id]);
  } catch (err) {
    stop();
    throw err;
  }
  const line = docker(['port', id, '9093/tcp']).split('\n')[0]!;
  const am: Alertmanager = {
    id,
    url: `http://127.0.0.1:${Number(line.slice(line.lastIndexOf(':') + 1))}`,
    logs: () => {
      const r = spawnSync('docker', ['logs', '--tail', '80', id], { encoding: 'utf8', timeout: 30_000 });
      return `${r.stdout}${r.stderr}`;
    },
    stop,
  };
  try {
    await until('Alertmanager 준비', 120_000, async () => (await fetch(`${am.url}/-/ready`)).status, (s) => s === 200, am);
  } catch (err) {
    stop();
    throw err;
  }
  return am;
}

export interface PushAlert {
  labels: Record<string, string>;
  annotations?: Record<string, string>;
  startsAt?: string;
  endsAt?: string;
}

/** Alertmanager API v2로 경보를 넣는다. 200이 아니면 던진다 */
export async function pushAlerts(am: Alertmanager, alerts: PushAlert[]): Promise<number> {
  const res = await fetch(`${am.url}/api/v2/alerts`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(alerts.map((a) => ({ labels: a.labels, annotations: a.annotations ?? {}, ...(a.startsAt ? { startsAt: a.startsAt } : {}), ...(a.endsAt ? { endsAt: a.endsAt } : {}) }))),
  });
  if (res.status !== 200) throw new Error(`경보 넣기 ${res.status}: ${await res.text()}`);
  return alerts.length;
}

export interface AmAlert {
  fingerprint: string;
  startsAt: string;
  labels: Record<string, string>;
  status: { state: string; inhibitedBy: string[] | null; silencedBy: string[] | null };
}

/** 지금 Alertmanager가 가진 경보 전부(억제·침묵 포함) */
export async function listAlerts(am: Alertmanager): Promise<AmAlert[]> {
  const res = await fetch(`${am.url}/api/v2/alerts?active=true&silenced=true&inhibited=true&unprocessed=true`);
  if (res.status !== 200) throw new Error(`경보 목록 ${res.status}`);
  return (await res.json()) as AmAlert[];
}

/** 경보 이름의 Alertmanager 경보(나타날 때까지 기다린다) */
export async function alertNamed(am: Alertmanager, alertname: string): Promise<AmAlert> {
  const all = await until(`${alertname} 경보가 목록에 나타남`, 60_000, () => listAlerts(am), (xs) => xs.some((a) => a.labels.alertname === alertname), am);
  return all.find((a) => a.labels.alertname === alertname)!;
}

/** Alertmanager 자체 지표 글에서 이름과 라벨이 맞는 시계열 값의 합 */
export async function amMetricSum(am: Alertmanager, name: string, labels: Record<string, string>): Promise<number> {
  const text = await (await fetch(`${am.url}/metrics`)).text();
  let sum = 0;
  for (const line of text.split('\n')) {
    const m = /^([a-zA-Z_:][a-zA-Z0-9_:]*)(?:\{([^}]*)\})?\s+(\S+)/.exec(line);
    if (!m || m[1] !== name) continue;
    const got = Object.fromEntries([...(m[2] ?? '').matchAll(/([a-zA-Z_][a-zA-Z0-9_]*)="([^"]*)"/g)].map((x) => [x[1]!, x[2]!]));
    if (Object.entries(labels).every(([k, v]) => got[k] === v)) sum += Number(m[3]);
  }
  return sum;
}
