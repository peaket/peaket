// F-02-6 T3: kind에서 ops-svc → queue-svc 제어 gRPC 왕복(상태 조회 Degraded)을 본다.
// - 전제: lane4-demo kind 클러스터가 이미 떠 있고 `node tools/local/cluster.mjs demo-status`가 15개 준비됨으로 끝난 상태.
//   새 클러스터를 만들지 않고 .cache/peaket-tools/kubeconfig-lane4-demo만 쓴다.
// - 현재 데모 무대는 queue-svc를 bundle 파드가 덮는다(demo-objects.mjs bundleServiceAliases). 독립 queue-svc Deployment와
//   queue-svc-control Service, queue control 환경 값이 없으므로 이 시험이 최소 패치를 하고 끝나면 되돌린다:
//   (a) bundle Deployment에 PEAKET_QUEUE_CONTROL_GRPC_PORT=50061·PEAKET_CONTROL_GRPC_HOST=0.0.0.0
//   (b) purchase 네임스페이스에 headless Service queue-svc-control(selector app.kubernetes.io/name=bundle, 50061)
//   (c) ops-svc Deployment에 PEAKET_QUEUE_CONTROL_GRPC_ADDR=queue-svc-control.purchase.svc.cluster.local:50061
// - 경로: ops-svc 파드 안에서 실제 dist의 controlTargetsFromEnv·GrpcControlTransport·ControlFanout을 써서 ApplyControl을 보낸다.
//   CreateCommand→2인 승인→재인증→명령 원장은 T1 정적·단위 시험이 이미 본다. 이 T3은 네트워크(ops 파드 → 제어 Service →
//   queue-svc 제어 포트)와 Redis notice→대기 상태 파일 pollHintMs의 실제 왕복이 목적이라 명령 수명주기 없이 ControlFanout만 탄다.
//   queue-svc 파드에 직접 붙어 끝내지 않고, 포트 포워드도 쓰지 않는다(README '이 PC로 잇는 법': Envoy RST로 전달이 통째로 끊긴 사고).
// - Redis는 클러스터 안 demo-valkey를 bundle 파드의 queue-svc.env 주소로 읽는다. 대기 상태 파일은 같은 bundle 파드에서
//   queue-svc dist의 RedisStateSnapshots·buildStateFiles로 만든 첫 조각을 본다(합성 회차 ID·일정, 실제 회차 데이터는 건드리지 않는다).
// - 실행(저장소 뿌리, Docker·kind를 새로 만들지 않는다):
//     node tools/local/cluster.mjs demo-status
//     node --test --test-timeout=600000 tools/local/e2e/f026-control-roundtrip.e2e.mjs
// - 끝나면 패치 셋을 되돌리고 합성 회차의 notice 키를 지운다. 중간에 끊기면 `docs/review/plans/F-02-6.md` §T3 실행 절차의
//   '수동 정리' 명령을 쓴다. 이 시험은 실제 AWS WAF·CloudFront·S3를 부르지 않는다.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const CLUSTER = 'lane4-demo';
const KUBECONFIG_FILE = join(REPO, '.cache', 'peaket-tools', `kubeconfig-${CLUSTER}`);
const PURCHASE = 'purchase';
const CORE = 'core';
const CONTROL_SERVICE = 'queue-svc-control';
const CONTROL_PORT = 50061;
const CONTROL_DNS = `${CONTROL_SERVICE}.${PURCHASE}.svc.cluster.local:${CONTROL_PORT}`;
const SERVICE_OWNER = 'peaket.io/f026-control-e2e';
const KUBECTL_TIMEOUT_MS = 150_000;
const EXEC_TIMEOUT_MS = 180_000;
const ROLLOUT_TIMEOUT_SECONDS = 120;
const WAIT_ENDPOINT_MS = 90_000;
const WAIT_TCP_MS = 90_000;

// cluster.mjs는 import 시 process.argv[2]로 demo 명령을 가른다. 이 파일은 demo로 시작하지 않으므로
// 클러스터·kubeconfig를 먼저 정하고 동적 import해 고정 판 kubectl 헬퍼를 그대로 쓴다.
process.env.PEAKET_CLUSTER = CLUSTER;
process.env.PEAKET_DEMO_CLUSTER = CLUSTER;
process.env.PEAKET_KUBECONFIG = KUBECONFIG_FILE;
const { kubectl, KUBECONFIG } = await import('../cluster.mjs');

assert.equal(resolve(KUBECONFIG), resolve(KUBECONFIG_FILE), `cluster.mjs가 다른 kubeconfig를 쓴다: ${KUBECONFIG}`);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const kc = (args, o = {}) => kubectl(args, { timeout: KUBECTL_TIMEOUT_MS, quiet: true, ...o });
const kcText = async (args, o = {}) => String(await kc(args, o)).trim();
const kcJson = async (args, o = {}) => JSON.parse(await kc(args, o));

/** 배포 하나의 컨테이너 env 값(없으면 undefined) */
function envValue(deploy, name) {
  const env = deploy?.spec?.template?.spec?.containers?.[0]?.env ?? [];
  const hit = env.find((e) => e.name === name);
  return hit?.value;
}

function envSnapshot(deploy, names) {
  return Object.fromEntries(names.map((name) => [name, envValue(deploy, name)]));
}

async function deployJson(namespace, name) {
  return kcJson(['-n', namespace, 'get', 'deploy', name, '-o', 'json']);
}

async function waitRollout(namespace, name) {
  await kc(['-n', namespace, 'rollout', 'status', `deploy/${name}`, `--timeout=${ROLLOUT_TIMEOUT_SECONDS}s`]);
}

/** set과 remove를 한 번에 보낸다(kubectl set env는 KEY=값과 KEY-를 함께 받는다) */
async function setDeployEnv(namespace, name, assignments) {
  if (assignments.length === 0) return;
  await kc(['-n', namespace, 'set', 'env', `deploy/${name}`, ...assignments]);
  await waitRollout(namespace, name);
}

/** 원래 값으로 되돌린다. 원래 없던 키는 지운다 */
async function restoreDeployEnv(namespace, name, original, keys) {
  const assignments = keys.map((key) => (original[key] === undefined ? `${key}-` : `${key}=${original[key]}`));
  await setDeployEnv(namespace, name, assignments);
}

/** headless Service의 EndpointSlice에 준비된 끝점과 포트가 있는가 */
async function endpointReady(namespace, service, port) {
  const list = await kcJson(['-n', namespace, 'get', 'endpointslice', '-l', `kubernetes.io/service-name=${service}`, '-o', 'json']);
  return (list.items ?? []).some(
    (slice) =>
      (slice.ports ?? []).some((p) => Number(p.port) === port) &&
      (slice.endpoints ?? []).some((e) => e.conditions?.ready === true && (e.addresses ?? []).length > 0),
  );
}

async function waitEndpoint(namespace, service, port, timeoutMs = WAIT_ENDPOINT_MS) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      if (await endpointReady(namespace, service, port)) return true;
    } catch {
      // Service·EndpointSlice가 아직 없다. 다음 바퀴에 다시 본다
    }
    if (Date.now() >= deadline) return false;
    await sleep(1_000);
  }
}

/** 마커 한 줄의 JSON을 읽는다(kubectl exec의 다른 출력과 섞이지 않게 마지막 줄을 쓴다) */
function markedJson(output, marker) {
  const line = String(output)
    .split(/\r?\n/)
    .reverse()
    .find((l) => l.startsWith(marker));
  assert.ok(line, `${marker} 줄이 없다:\n${output}`);
  return JSON.parse(line.slice(marker.length).trim());
}

/** 파드 안에서 표준 입력으로 Node ESM 스크립트를 돌린다(셸 인용 없이 env로 값을 넘긴다) */
async function execNode(namespace, deployment, script, env) {
  const assignments = Object.entries(env).map(([key, value]) => `${key}=${String(value)}`);
  return kc(['exec', '-i', '-n', namespace, `deploy/${deployment}`, '--', 'env', ...assignments, 'node', '--input-type=module', '-'], {
    input: script,
    timeout: EXEC_TIMEOUT_MS,
  });
}

// ===================== 파드 안 스크립트 =====================

/**
 * ops-svc 파드 안에서 실제 제어 스택(ControlFanout·GrpcControlTransport·ConfiguredControlTargets)으로 ApplyControl 하나를 보낸다.
 * 주소는 ops-svc가 시작할 때 읽은 환경 값과 같은 PEAKET_QUEUE_CONTROL_GRPC_ADDR에서 온다(명령 값에서 주소를 읽지 않는다).
 */
const OPS_APPLY_SCRIPT = String.raw`
import { controlTargetsFromEnv } from '/app/dist/adapters/control-targets.js';
import { GrpcControlTransport } from '/app/dist/adapters/grpc-control-sender.js';
import { ControlFanout } from '/app/dist/modules/commands/application/dispatch-control.js';

const commandId = process.env.F026_COMMAND_ID;
const version = Number(process.env.F026_VERSION);
const scope = process.env.F026_SCOPE;
const on = process.env.F026_ON === '1';
const { targets, missing } = controlTargetsFromEnv(process.env);
if (missing.includes('queue-svc')) throw new Error('queue-svc control address is missing');
const transport = new GrpcControlTransport();
// ControlFanout의 기본 sleep은 unref 타이머라, 서버가 없는 이 일회성 프로세스가 재시도 전에 끝날 수 있다
const fanout = new ControlFanout({
  targets,
  transport,
  clock: { now: () => Date.now() },
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
});
try {
  const deliveries = [
    { service: 'queue-svc', scope, kind: 'CONTROL_KIND_STATE_DEGRADED', desiredStateJson: JSON.stringify({ stateDegraded: on }) },
  ];
  const r = await fanout.deliver({ commandId, version, deliveries, startedAtMs: Date.now() });
  console.log('F026_APPLY ' + JSON.stringify({ ok: r.ok, acked: r.acked ?? 0, ackedAtMs: r.ackedAtMs ?? null, error: r.error ?? null, missing }));
} finally {
  transport.close();
}
`;

/**
 * bundle 파드 안에서 queue-svc dist의 실제 코드로 notice 해시와 대기 상태 파일 첫 조각의 pollHintMs를 읽는다.
 * 회차는 이 실행만의 합성 UUID이고 일정도 합성이다(실제 회차 행·일정 사본을 읽거나 쓰지 않는다).
 */
const BUNDLE_STATE_SCRIPT = String.raw`
import { readFileSync } from 'node:fs';
import { createHotRedis } from '@peaket/platform';
import { RedisStateSnapshots } from '/app/node_modules/@peaket/queue-svc/dist/modules/state/adapters/redis-state-snapshots.js';
import { buildStateFiles } from '/app/node_modules/@peaket/queue-svc/dist/modules/state/domain/state.js';

const scope = process.env.F026_SCOPE;
const text = readFileSync('/etc/peaket/bundle/queue-svc.env', 'utf8');
const env = Object.fromEntries(
  text
    .split(/\r?\n/)
    .filter((line) => line !== '' && !line.startsWith('#'))
    .map((line) => {
      const at = line.indexOf('=');
      return [line.slice(0, at), line.slice(at + 1)];
    }),
);
const redis = await createHotRedis({ url: env.PEAKET_QUEUE_REDIS_URL });
try {
  const key = 'q:{event:' + scope + '}:notice';
  const raw = await redis.command(['HGETALL', key], { key });
  const fields = {};
  if (Array.isArray(raw)) {
    for (let i = 0; i + 1 < raw.length; i += 2) fields[String(raw[i])] = String(raw[i + 1]);
  } else {
    for (const [k, v] of Object.entries(raw ?? {})) fields[k] = String(v);
  }
  const snap = await new RedisStateSnapshots(redis).read(scope);
  const now = Date.now();
  const schedule = { opensAtMs: now - 60_000, startsAtMs: now + 30 * 60 * 60_000, lobbyShuffle: false, openBatch: true };
  const body = JSON.parse(buildStateFiles(snap, schedule, now, {}, scope)[0].body);
  console.log('F026_STATE ' + JSON.stringify({ fields, stateDegraded: snap.notice?.stateDegraded === true, pollHintMs: body.pollHintMs }));
} finally {
  await redis.close();
}
`;

/** 합성 회차의 notice 키만 지운다(실제 회차 키는 건드리지 않는다) */
const BUNDLE_CLEAN_SCRIPT = String.raw`
import { readFileSync } from 'node:fs';
import { createHotRedis } from '@peaket/platform';

const scope = process.env.F026_SCOPE;
const text = readFileSync('/etc/peaket/bundle/queue-svc.env', 'utf8');
const env = Object.fromEntries(
  text
    .split(/\r?\n/)
    .filter((line) => line !== '' && !line.startsWith('#'))
    .map((line) => {
      const at = line.indexOf('=');
      return [line.slice(0, at), line.slice(at + 1)];
    }),
);
const redis = await createHotRedis({ url: env.PEAKET_QUEUE_REDIS_URL });
try {
  const key = 'q:{event:' + scope + '}:notice';
  await redis.command(['DEL', key], { key });
  console.log('F026_CLEAN ok');
} finally {
  await redis.close();
}
`;

/** ops-svc 파드에서 제어 Service 이름이 풀리고 TCP가 열리는지(첫 gRPC 전에 네트워크를 먼저 본다) */
const OPS_TCP_SCRIPT = String.raw`
import net from 'node:net';

const raw = process.env.F026_TARGET || '';
const at = raw.lastIndexOf(':');
const host = raw.slice(0, at);
const port = Number(raw.slice(at + 1));
if (!host || !Number.isInteger(port) || port <= 0) throw new Error('F026_TARGET is not host:port');
await new Promise((resolve, reject) => {
  const socket = net.connect({ host, port });
  const timer = setTimeout(() => {
    socket.destroy();
    reject(new Error('connect timeout'));
  }, 3_000);
  socket.once('connect', () => {
    clearTimeout(timer);
    socket.end();
    resolve();
  });
  socket.once('error', (err) => {
    clearTimeout(timer);
    reject(err);
  });
});
console.log('F026_TCP ok');
`;

async function waitControlTcp(timeoutMs = WAIT_TCP_MS) {
  const deadline = Date.now() + timeoutMs;
  let last = '';
  for (;;) {
    try {
      const out = await execNode(CORE, 'ops-svc', OPS_TCP_SCRIPT, { F026_TARGET: CONTROL_DNS });
      if (String(out).includes('F026_TCP ok')) return true;
      last = String(out).trim();
    } catch (e) {
      last = String(e?.stderr ?? e?.message ?? e);
    }
    if (Date.now() >= deadline) {
      console.error(`제어 Service TCP 확인 실패: ${last}`);
      return false;
    }
    await sleep(1_000);
  }
}

// ===================== 이 실행의 값 =====================

const scope = randomUUID();
const commandOnId = randomUUID();
const commandOffId = randomUUID();
const versionOn = Date.now();
const versionOff = versionOn + 1;

let clusterReachable = false;
let controlServiceOwned = false;
let bundleOriginal = {};
let opsOriginal = {};
let bundlePatched = [];
let opsPatched = [];
let onState;

before(async () => {
  assert.ok(existsSync(KUBECONFIG_FILE), `kubeconfig가 없다: ${KUBECONFIG_FILE}. lane4-demo 무대를 먼저 확인한다`);
  const context = await kcText(['config', 'current-context']);
  assert.match(context, new RegExp(CLUSTER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), `현재 context가 ${CLUSTER}가 아니다: ${context}`);
  clusterReachable = true;

  // 무대가 이미 준비됐는지(새로 만들지 않는다)
  await waitRollout(PURCHASE, 'bundle');
  await waitRollout(CORE, 'ops-svc');
  await waitRollout(PURCHASE, 'demo-valkey');

  const bundleBefore = await deployJson(PURCHASE, 'bundle');
  const opsBefore = await deployJson(CORE, 'ops-svc');
  const bundleKeys = ['PEAKET_QUEUE_CONTROL_GRPC_PORT', 'PEAKET_CONTROL_GRPC_HOST'];
  bundleOriginal = envSnapshot(bundleBefore, bundleKeys);
  opsOriginal = envSnapshot(opsBefore, ['PEAKET_QUEUE_CONTROL_GRPC_ADDR']);
  const opsAddrs = envValue(opsBefore, 'PEAKET_QUEUE_CONTROL_GRPC_ADDRS');
  // 깨끗한 무대에서만 돈다. 앞선 실행이 남긴 queue 전용 env를 그대로 '원래 값'으로 오해하지 않는다.
  // PEAKET_CONTROL_GRPC_HOST는 다른 제어 받는 쪽도 함께 쓰는 이름이라 남았는지로 보지 않는다(포트·주소만 본다).
  // _ADDRS는 우리가 쓰지 않지만 control-targets가 _ADDR보다 먼저 읽으므로, 다른 값이 있으면 조용히 다른 곳으로 보내지 않게 멈춘다
  const leftovers = [
    ...(bundleOriginal.PEAKET_QUEUE_CONTROL_GRPC_PORT !== undefined ? ['bundle PEAKET_QUEUE_CONTROL_GRPC_PORT'] : []),
    ...(opsOriginal.PEAKET_QUEUE_CONTROL_GRPC_ADDR !== undefined ? ['ops-svc PEAKET_QUEUE_CONTROL_GRPC_ADDR'] : []),
    ...(opsAddrs !== undefined ? ['ops-svc PEAKET_QUEUE_CONTROL_GRPC_ADDRS'] : []),
  ];
  assert.deepEqual(leftovers, [], `이전 실행이 남긴 제어 env가 있다. 수동 정리 뒤 다시 실행한다: ${leftovers.join(', ')}`);

  // 제어 전용 headless Service. 이미 있으면 이 시험이 만든 표식이 있어야 한다(낯선 Service를 덮지 않는다)
  let existing;
  try {
    existing = await kcJson(['-n', PURCHASE, 'get', 'svc', CONTROL_SERVICE, '-o', 'json']);
  } catch {
    existing = undefined;
  }
  if (existing) {
    assert.equal(existing.metadata?.labels?.[SERVICE_OWNER], 'roundtrip', `${CONTROL_SERVICE}가 이미 있는데 이 시험이 만든 것이 아니다. 손대지 않고 멈춘다`);
    assert.equal(existing.spec?.clusterIP, 'None', `${CONTROL_SERVICE}가 headless가 아니다`);
    // 앞선 실행이 중간에 끊겨 남긴 것도 이 시험 소유다. 끝나면 지운다
    controlServiceOwned = true;
  } else {
    const service = {
      apiVersion: 'v1',
      kind: 'Service',
      metadata: {
        name: CONTROL_SERVICE,
        namespace: PURCHASE,
        labels: { 'app.kubernetes.io/part-of': 'peaket', [SERVICE_OWNER]: 'roundtrip' },
      },
      spec: {
        clusterIP: 'None',
        selector: { 'app.kubernetes.io/name': 'bundle' },
        ports: [{ name: 'control', protocol: 'TCP', port: CONTROL_PORT, targetPort: CONTROL_PORT }],
      },
    };
    await kc(['-n', PURCHASE, 'apply', '-f', '-'], { input: JSON.stringify(service) });
    controlServiceOwned = true;
  }

  // (a) bundle 안 queue-svc가 제어 포트를 열게 한다. 파일 env(queue-svc.env)가 없는 값이라 공통 env가 그대로 내려간다
  const desiredBundle = { PEAKET_QUEUE_CONTROL_GRPC_PORT: String(CONTROL_PORT), PEAKET_CONTROL_GRPC_HOST: '0.0.0.0' };
  bundlePatched = Object.keys(desiredBundle).filter((key) => bundleOriginal[key] !== desiredBundle[key]);
  await setDeployEnv(PURCHASE, 'bundle', bundlePatched.map((key) => `${key}=${desiredBundle[key]}`));

  // (c) ops-svc가 queue-svc 제어 주소를 알게 한다(local·ci는 나머지 셋이 없어도 시작한다)
  const desiredOps = { PEAKET_QUEUE_CONTROL_GRPC_ADDR: CONTROL_DNS };
  opsPatched = Object.keys(desiredOps).filter((key) => opsOriginal[key] !== desiredOps[key]);
  await setDeployEnv(CORE, 'ops-svc', opsPatched.map((key) => `${key}=${desiredOps[key]}`));

  assert.ok(await waitEndpoint(PURCHASE, CONTROL_SERVICE, CONTROL_PORT), `${CONTROL_SERVICE}의 준비된 끝점이 없다`);
  assert.ok(await waitControlTcp(), `ops-svc 파드에서 ${CONTROL_DNS} TCP가 열리지 않았다`);

  console.log(`F026_E2E scope=${scope} on=${commandOnId}@${versionOn} off=${commandOffId}@${versionOff}`);
});

after(async () => {
  const problems = [];
  const step = async (name, fn) => {
    try {
      await fn();
    } catch (e) {
      problems.push(`${name}: ${e?.message ?? e}`);
    }
  };
  if (clusterReachable) {
    // Redis를 먼저 지운다(패치를 되돌리면 bundle이 다시 뜨므로 그 전에).
    // 제어 포트 패치 전에 멈췄으면 이 실행이 notice를 쓸 수 없으므로 지우지 않는다
    if (bundlePatched.includes('PEAKET_QUEUE_CONTROL_GRPC_PORT')) {
      await step('합성 notice 삭제', async () => {
        const out = await execNode(PURCHASE, 'bundle', BUNDLE_CLEAN_SCRIPT, { F026_SCOPE: scope });
        assert.ok(String(out).includes('F026_CLEAN ok'), String(out));
      });
    }
    await step('bundle env 복구', async () => {
      await restoreDeployEnv(PURCHASE, 'bundle', bundleOriginal, bundlePatched);
    });
    await step('ops-svc env 복구', async () => {
      await restoreDeployEnv(CORE, 'ops-svc', opsOriginal, opsPatched);
    });
    await step('queue-svc-control Service 삭제', async () => {
      if (controlServiceOwned) await kc(['-n', PURCHASE, 'delete', 'svc', CONTROL_SERVICE, '--ignore-not-found']);
    });
  }
  if (problems.length > 0) throw new Error(`T3 시험 뒤 정리가 끝나지 않았다:\n${problems.join('\n')}`);
});

// ===================== 시험 =====================

test('F026-T3 ① queue-svc-control headless Service와 ops-svc의 queue control 주소가 준비됐다', async () => {
  const svc = await kcJson(['-n', PURCHASE, 'get', 'svc', CONTROL_SERVICE, '-o', 'json']);
  assert.equal(svc.spec?.clusterIP, 'None', '제어 전용 Service는 headless여야 한다');
  const port = (svc.spec?.ports ?? []).find((p) => p.name === 'control');
  assert.ok(port, 'control 포트가 없다');
  assert.equal(Number(port.port), CONTROL_PORT);
  assert.equal(Number(port.targetPort), CONTROL_PORT);
  assert.equal(svc.spec?.selector?.['app.kubernetes.io/name'], 'bundle', '데모의 queue-svc는 bundle 파드가 덮는다');

  // 업무 Service(queue-svc:8080)에는 제어 포트가 열리지 않아야 한다(제어 전용 Service로만 간다)
  const main = await kcJson(['-n', PURCHASE, 'get', 'svc', 'queue-svc', '-o', 'json']);
  assert.ok(!(main.spec?.ports ?? []).some((p) => Number(p.port) === CONTROL_PORT), 'queue-svc 업무 Service에 제어 포트가 열려 있다');

  assert.ok(await waitEndpoint(PURCHASE, CONTROL_SERVICE, CONTROL_PORT, 10_000), '제어 Service의 준비된 끝점이 없다');
  assert.ok(await waitControlTcp(10_000), 'ops-svc 파드에서 제어 Service TCP가 열리지 않았다');

  const ops = await deployJson(CORE, 'ops-svc');
  assert.equal(envValue(ops, 'PEAKET_QUEUE_CONTROL_GRPC_ADDR'), CONTROL_DNS, 'ops-svc에 queue control 주소가 없다');
  const bundle = await deployJson(PURCHASE, 'bundle');
  assert.equal(envValue(bundle, 'PEAKET_QUEUE_CONTROL_GRPC_PORT'), String(CONTROL_PORT), 'bundle에 queue control 포트가 없다');
});

test('F026-T3 ② ops-svc ControlFanout → queue-svc ApplyControl이 notice와 pollHintMs를 켠다', async () => {
  const result = await applyControl(true, commandOnId, versionOn);
  assert.equal(result.ok, true, `ApplyControl 실패: ${JSON.stringify(result)}`);
  assert.ok(result.acked >= 1, `ack가 없다: ${JSON.stringify(result)}`);

  const state = await readState();
  assert.equal(state.fields.stateDegraded, '1', 'notice.stateDegraded가 1이 아니다');
  assert.equal(state.fields.stateDegradedRev, String(versionOn), 'notice.stateDegradedRev가 보낸 판이 아니다');
  assert.equal(state.fields.stateDegradedCmd, commandOnId, 'notice.stateDegradedCmd가 보낸 명령 ID가 아니다');
  assert.equal(state.fields.version, String(versionOn), 'notice.version이 마지막 적용 판이 아니다');
  assert.equal(state.fields.commandId, commandOnId, 'notice.commandId가 마지막 명령 ID가 아니다');
  assert.equal(state.stateDegraded, true, '대기 상태 파일이 stateDegraded를 읽지 못했다');
  assert.equal(state.pollHintMs, 1_000, '상태 조회 Degraded의 pollHintMs가 1,000이 아니다(기존 F026-STATE ⑥ 값)');
  onState = state;
});

test('F026-T3 ③ 같은 commandId·version 재전송은 같은 결과이고 notice를 다시 쓰지 않는다(멱등)', async () => {
  const again = await applyControl(true, commandOnId, versionOn);
  assert.equal(again.ok, true, `같은 판 재전송 실패: ${JSON.stringify(again)}`);
  assert.deepEqual(await readState(), onState, '같은 commandId·version 재전송이 notice를 바꿨다');
});

test('F026-T3 ④ 새 판의 끄기는 stateDegraded=0·pollHintMs=0이고, 낮은 판·같은 판 재전송은 덮지 않는다', async () => {
  const off = await applyControl(false, commandOffId, versionOff);
  assert.equal(off.ok, true, `끄기 실패: ${JSON.stringify(off)}`);

  const state = await readState();
  assert.equal(state.fields.stateDegraded, '0', 'notice.stateDegraded가 0이 아니다');
  assert.equal(state.fields.stateDegradedRev, String(versionOff), 'notice.stateDegradedRev가 끄기 판이 아니다');
  assert.equal(state.fields.stateDegradedCmd, commandOffId, 'notice.stateDegradedCmd가 끄기 명령 ID가 아니다');
  assert.equal(state.stateDegraded, false, '대기 상태 파일이 stateDegraded를 끄지 못했다');
  assert.equal(state.pollHintMs, 0, '끈 뒤 pollHintMs가 0이 아니다');

  // 같은 commandId·version 재전송
  const same = await applyControl(false, commandOffId, versionOff);
  assert.equal(same.ok, true, `같은 끄기 판 재전송 실패: ${JSON.stringify(same)}`);
  assert.deepEqual(await readState(), state, '같은 끄기 판 재전송이 notice를 바꿨다');

  // 더 낮은 판(켜기)이 최신 끄기를 덮지 않는다. queue-svc는 지금 판을 ack로 돌려준다
  const stale = await applyControl(true, commandOnId, versionOn);
  assert.equal(stale.ok, true, `낮은 판 재전송 실패: ${JSON.stringify(stale)}`);
  assert.deepEqual(await readState(), state, '낮은 판이 최신 끄기를 덮었다');
});

// ===================== 호출 도우미 =====================

async function applyControl(on, commandId, version) {
  const out = await execNode(CORE, 'ops-svc', OPS_APPLY_SCRIPT, {
    F026_COMMAND_ID: commandId,
    F026_VERSION: version,
    F026_SCOPE: scope,
    F026_ON: on ? '1' : '0',
  });
  return markedJson(out, 'F026_APPLY ');
}

async function readState() {
  const out = await execNode(PURCHASE, 'bundle', BUNDLE_STATE_SCRIPT, { F026_SCOPE: scope });
  return markedJson(out, 'F026_STATE ');
}
