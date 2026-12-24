// Game Day 훈련 도구의 시험(OPS-460·470·490, MSR-060, GAMEDAY-prep). Docker·클러스터를 쓰지 않는다.
// 가장 중요한 것: 주입 안 됨·표본 없음·부하 없음·복구 확인 없음·경보 규칙 없음이 '통과'가 되지 않는다.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { parse as parseYaml } from 'yaml';
import { localKafkaManifest, localKafkaNodes, kafkaTopicArgs } from '../../tools/local/v1-objects.mjs';
import { parseArgs } from '../runner/args.mjs';
import { DRILLS, drillOf } from '../runner/gameday-drills.mjs';
import { ENGINE_DEFAULTS, judgeDrill, ok, fail, openJournal, runDrill } from '../runner/gameday-engine.mjs';
import { createKube, STAGES } from '../runner/gameday-kube.mjs';
import { assertOwned, cleanupPitr, judgePitr, PITR, pitrNames, recoveryConf, runArgs, runPitr } from '../runner/gameday-pitr.mjs';
import { gamedayRuleGroups, roleDeployment, routerConf, RULE_FILES, SPLIT_ROLES, splitEnvFiles, splitObjects } from '../runner/gameday-stage.mjs';

const tempFile = () => join(mkdtempSync(join(tmpdir(), 'gd-')), 'journal.json');

// ───────────── 훈련 틀 ─────────────

const SPEC = Object.freeze({
  id: 'G-TEST', stage: 'v1', fault: { kind: 'x' }, holdSec: 20, watch: [], traffic: 'rate', alerts: ['burn'],
  invariants: [{ name: '오버셀', judge: ({ after }) => (after.some((s) => s.metrics.oversold > 0) ? fail('1건') : ok('0건')) }],
  checks: [{ name: '회복', judge: () => ok('됨') }],
});

/** 시간이 바로 흐르는 무대. o로 한 부분만 망가뜨린다 */
function stage(o = {}) {
  let t = 1_000_000;
  let injectedAt = null;
  const undone = [];
  const deps = {
    now: () => t,
    sleep: async (ms) => { t += ms; },
    guard: async () => {},
    preflight: async () => o.missing ?? [],
    rules: async () => (o.rules === undefined ? ['burn'] : o.rules),
    async sample() {
      if (o.sampleFails) throw new Error('읽지 못함');
      const firing = injectedAt !== null && t - injectedAt >= (o.alertAfterMs ?? 10_000) && !o.silent;
      return { workloads: {}, metrics: { rate: o.noLoad ? 0 : 5, oversold: o.oversold ?? 0 }, alerts: firing || o.alreadyFiring ? ['burn'] : [], hostCpuPct: o.cpu === undefined ? 40 : o.cpu };
    },
    async inject(f, journal) {
      injectedAt = t;
      journal({ op: 'first' });
      if (o.injectFails) throw new Error('주입 명령 실패');
      journal({ op: 'second' });
    },
    prove: async () => ({ ok: !(o.notProven || (o.fadesAfterMs && t - injectedAt > o.fadesAfterMs)), evidence: '증거' }),
    async undo(step) {
      if (o.undoFails === step.op) throw new Error('되돌리기 실패');
      undone.push(step.op);
    },
    recovered: async () => {
      if (o.recoveryUnreadable) throw new Error('읽지 못함');
      return { ok: !o.neverRecovers, evidence: '상태' };
    },
  };
  return { deps, undone, wasInjected: () => injectedAt !== null };
}
async function drill(o = {}, spec = SPEC, more = {}) {
  const s = stage(o);
  const file = tempFile();
  const result = await runDrill(spec, s.deps, { journal: openJournal(file), ...more });
  return { ...s, file, result };
}

test('GD-01 모든 증거가 갖춰진 훈련만 통과하고, 되돌리기는 거꾸로 하고 일지를 지운다', async () => {
  const { result, undone, file } = await drill();
  assert.equal(result.verdict, '통과', result.reasons.join('; '));
  assert.ok(result.detectionSec >= 10 && result.detectionSec <= 14);
  assert.deepEqual(undone, ['second', 'first']);
  assert.equal(existsSync(file), false);
});

test('GD-02 확인하지 못한 것이 하나라도 있으면 통과가 아니라 판정 못 함이다', async () => {
  const cases = {
    '주입이 걸렸는지 확인 못 함': [{ notProven: true }, /주입이 걸렸음을 확인하지 못했다/],
    '관측 도중 장애가 풀림': [{ fadesAfterMs: 5_000 }, /끝날 때까지 걸려 있었는지/],
    '경보 규칙이 안 실림': [{ rules: [] }, /실려 있지 않다/],
    '규칙 목록을 읽지 못함': [{ rules: null }, /실려 있지 않다/],
    '주입 전부터 울리던 경보': [{ alreadyFiring: true }, /주입 전부터/],
    '호스트 CPU를 읽지 못함': [{ cpu: null }, /CPU를 읽지 못했다/],
    '복구를 읽지 못함': [{ recoveryUnreadable: true }, /복구를 확인하지 못했다/],
    '주입 명령이 도중에 실패': [{ injectFails: true }, /주입이 걸렸음을 확인하지 못했다/],
    '무대 준비 안 됨': [{ missing: ['Kafka가 없다'] }, /Kafka가 없다/],
  };
  for (const [name, [o, reason]] of Object.entries(cases)) {
    const { result } = await drill(o);
    assert.equal(result.verdict, '판정 못 함', name);
    assert.match(result.reasons.join('; '), reason, name);
  }
});

test('GD-03 표본이 없으면 통과하지 않고, 부하가 없으면 장애를 내지도 않는다', async () => {
  const idle = await drill({ noLoad: true });
  assert.equal(idle.result.verdict, '판정 못 함');
  assert.equal(idle.wasInjected(), false);
  const blind = await drill({ sampleFails: true }, { ...SPEC, traffic: undefined, invariants: [] });
  assert.equal(blind.result.verdict, '판정 못 함');
  const none = judgeDrill(SPEC, { injection: { proven: true, heldUntilEnd: true, atMs: 0 }, samples: [], rules: ['burn'], recovery: { undone: true, recovered: true } });
  assert.equal(none.verdict, '판정 못 함');
});

test('GD-04 확인했는데 틀린 것은 미달이고, 포화된 호스트의 결과는 무효다', async () => {
  assert.equal((await drill({ silent: true })).result.verdict, '미달');
  assert.equal((await drill({ neverRecovers: true })).result.verdict, '미달');
  assert.equal((await drill({ alertAfterMs: 70_000 }, { ...SPEC, holdSec: 90 })).result.verdict, '미달');
  assert.equal((await drill({ cpu: 90 })).result.verdict, '무효');
  const oversold = await drill({ cpu: 90, oversold: 1 });
  assert.equal(oversold.result.verdict, '미달', '포화를 핑계로 오버셀을 지우지 않는다');
});

test('GD-05 정본의 일부를 이 무대가 보지 못하면 나머지가 다 맞아도 통과가 아니다', async () => {
  const { result } = await drill({}, { ...SPEC, notCovered: ['운영 명령의 전파'] });
  assert.equal(result.verdict, '판정 못 함');
  assert.equal(result.reasons.length, 1);
  const noAlert = await drill({}, { ...SPEC, alerts: undefined, alertGap: '규칙 파일이 없다' });
  assert.match(noAlert.result.reasons.join(), /규칙 파일이 없다/);
});

test('GD-06 주입이 도중에 실패하거나 중단돼도 그때까지 바꾼 것을 되돌린다', async () => {
  assert.deepEqual((await drill({ injectFails: true })).undone, ['first']);
  assert.deepEqual((await drill({ notProven: true })).undone, ['second', 'first']);
  const abort = new AbortController();
  const s = stage();
  const inject = s.deps.inject;
  s.deps.inject = async (...a) => { await inject(...a); abort.abort(); };
  const result = await runDrill(SPEC, s.deps, { journal: openJournal(tempFile()), signal: abort.signal });
  assert.deepEqual(s.undone, ['second', 'first']);
  assert.equal(result.verdict, '판정 못 함');
});

test('GD-07 되돌리지 못한 단계는 일지에 남아 다음 훈련을 막고, 새 프로세스가 이어서 되돌린다', async () => {
  const { result, undone, file } = await drill({ undoFails: 'second' });
  assert.notEqual(result.verdict, '통과');
  assert.deepEqual(undone, ['first'], '하나가 실패해도 나머지는 되돌린다');
  const again = stage();
  await assert.rejects(runDrill(SPEC, again.deps, { journal: openJournal(file) }), /되돌리지 못한 훈련/);
  assert.equal(again.wasInjected(), false);
  const seen = [];
  assert.equal((await openJournal(file).undoAll(async (step) => { seen.push(step.op); })).ok, true);
  assert.deepEqual(seen, ['second']);
  assert.equal(existsSync(file), false);
});

test('GD-08 대상 확인이 실패하면 아무것도 읽거나 바꾸지 않는다', async () => {
  const s = stage();
  const file = tempFile();
  s.deps.guard = async () => { throw new Error('다른 클러스터'); };
  s.deps.sample = s.deps.preflight = async () => assert.fail('확인 전에 불렀다');
  await assert.rejects(runDrill(SPEC, s.deps, { journal: openJournal(file) }), /다른 클러스터/);
  assert.equal(existsSync(file), false);
});

// ───────────── 실제 무대 부품 ─────────────

/** kubectl·docker 대신 답하는 작은 클러스터 */
function fakeCluster(o = {}) {
  const calls = [];
  const deploys = { bundle: { replicas: 3 }, 'purchase-svc': { replicas: 2 }, ...o.deploys };
  const podsOf = (name) => Array.from({ length: deploys[name].replicas }, (_, i) => ({
    metadata: { name: `${name}-${i}`, uid: `${name}-uid-${i}`, labels: {}, annotations: {} },
    status: { phase: 'Running', podIP: `10.0.0.${i + 1}`, conditions: [{ type: 'Ready', status: 'True' }], containerStatuses: [{ name: 'app', restartCount: o.restarts?.() ?? 0, containerID: `containerd://${'a'.repeat(16)}` }] },
    spec: { containers: [{ name: 'app' }] },
  }));
  const exec = async (cmd, args, opt = {}) => {
    calls.push([cmd, ...args].join(' '));
    const a = cmd === 'docker' ? args : args.slice(2);
    const custom = o.answer?.(cmd, a, opt);
    if (custom !== undefined) return custom;
    if (cmd === 'docker' && a[0] === 'inspect') return JSON.stringify([{ State: { Running: o.running ?? true }, Config: { Labels: { 'io.x-k8s.kind.cluster': o.label ?? 'peaket' } }, NetworkSettings: { Ports: { '6443/tcp': [{ HostPort: '45000' }] } } }]);
    if (a[0] === 'config') return JSON.stringify({ 'current-context': o.context ?? 'kind-peaket', clusters: [{ cluster: { server: o.server ?? 'https://127.0.0.1:45000' } }] });
    if (a[0] === 'get' && a[1] === 'nodes') return JSON.stringify({ items: (o.nodes ?? ['peaket-control-plane']).map((name) => ({ metadata: { name } })) });
    if (a[2] === 'get' && a[3] === 'deploy') { const d = deploys[a[4]]; return JSON.stringify({ spec: { replicas: d.replicas, selector: { matchLabels: { app: a[4] } }, template: { spec: { containers: [{ name: 'app', args: [] }] } } }, status: { readyReplicas: d.replicas, updatedReplicas: d.replicas } }); }
    if (a[2] === 'get' && a[3] === 'pods') return JSON.stringify({ items: podsOf(a[5].split('=')[1]) });
    if (a[2] === 'scale') { deploys[a[3].slice(7)].replicas = Number(a[4].split('=')[1]); return ''; }
    return '';
  };
  const kube = createKube({ stage: 'v1', kubectlPath: 'kubectl', kubeconfig: 'x/kubeconfig-peaket', lockTag: 'me', exec, sleep: async () => {}, ...o.kube });
  return { kube, calls, deploys };
}

test('GD-10 정해 둔 클러스터가 아니면 막고, 확인하기 전에는 어떤 명령도 보내지 않는다', async () => {
  await fakeCluster().kube.guard();
  const wrong = {
    '다른 접속 설정': { context: 'kind-other' }, '이 PC가 아닌 서버': { server: 'https://10.0.0.5:45000' }, '다른 노드의 포트': { server: 'https://127.0.0.1:45999' },
    '다른 kind 꼬리표': { label: 'lane4-demo' }, '꺼진 노드': { running: false }, '노드가 둘': { nodes: ['peaket-control-plane', 'peaket-worker'] },
    '다른 설정 파일': { kube: { kubeconfig: 'x/kubeconfig-lane4-demo' } },
  };
  for (const [name, o] of Object.entries(wrong)) {
    const { kube, calls } = fakeCluster(o);
    await assert.rejects(kube.guard(), /대상 확인 실패/, name);
    const before = calls.length;
    await assert.rejects(async () => kube.kc('v1', ['get', 'pods']), /확인하기 전/, name);
    assert.equal(calls.length, before, name);
  }
  assert.throws(() => createKube({ stage: 'prod' }), /모르는 무대/);
});

test('GD-11 무대 밖 네임스페이스에는 명령을 보내지 않는다', async () => {
  const { kube } = fakeCluster();
  await kube.guard();
  for (const ns of ['kube-system', 'default', 'purchase', '--all-namespaces']) assert.throws(() => kube.kc(ns, ['get', 'pods']), /네임스페이스가 아니다/);
  for (const d of DRILLS) {
    const used = [...d.watch, ...(d.fault.targets ?? []), ...(d.requires ?? []), d.fault].map((x) => x.ns).filter(Boolean);
    for (const ns of used) assert.ok(STAGES[d.stage].namespaces.includes(ns), `${d.id}: ${ns}`);
  }
});

test('GD-12 모두 끄기는 바꾸기 전에 복제 수를 적고, 파드가 남아 있으면 걸렸다고 하지 않는다', async () => {
  const { kube, deploys } = fakeCluster();
  await kube.guard();
  const fault = { kind: 'scale-zero', targets: [{ ns: 'v1', name: 'purchase-svc' }] };
  assert.equal((await kube.prove(fault)).ok, false);
  const steps = [];
  await kube.inject(fault, (s) => { assert.equal(deploys['purchase-svc'].replicas, 2, '적기 전에 바꿨다'); steps.push(s); });
  assert.equal((await kube.prove(fault)).ok, true);
  for (const s of steps) await kube.undo(s);
  assert.equal(deploys['purchase-svc'].replicas, 2);
});

test('GD-13 멈춘 프로세스는 상태가 모두 T일 때만 걸린 것이고, 도중에 다시 뜨면 아니다', async () => {
  let state = 'S';
  let restarts = 0;
  const { kube, calls } = fakeCluster({
    restarts: () => restarts,
    answer(cmd, a) {
      if (cmd !== 'docker' || a[0] !== 'exec') return undefined;
      if (a[2] === 'crictl') return JSON.stringify({ info: { pid: 4242 } });
      const script = a[4];
      if (script.includes('readlink')) return '4242\n4243\n';
      if (script.includes('kill -s')) { if (state !== 'stuck') state = a[6] === 'STOP' ? 'T' : 'S'; return ''; }
      if (script.includes('/stat')) return `${state}\n${state}\n`;
      return undefined;
    },
  });
  await kube.guard();
  const steps = [];
  const fault = { kind: 'process-stop', ns: 'v1', selector: 'app=purchase-svc', container: 'app', only: 1 };
  const handle = await kube.inject(fault, (s) => { assert.equal(calls.some((c) => c.includes('kill -s')), false, '적기 전에 멈췄다'); steps.push(s); });
  assert.equal((await kube.prove(fault, handle)).ok, true);
  state = 'S';
  assert.equal((await kube.prove(fault, handle)).ok, false);
  state = 'T'; restarts = 1;
  assert.equal((await kube.prove(fault, handle)).ok, false);
  await kube.undo(steps[0]);
  assert.equal(state, 'S');
});

test('GD-13b 브로커를 멈추기 전에 운영자부터 멈추고, 멈추지 않으면 브로커를 건드리지 않는다', async () => {
  let t = 0;
  let paused = false;
  const { kube, calls } = fakeCluster({
    kube: { now: () => t, sleep: async (ms) => { t += ms; } },
    answer(cmd, a) {
      if (cmd === 'docker' && a[0] === 'exec') return a[2] === 'crictl' ? JSON.stringify({ info: { pid: 7 } }) : a[4].includes('readlink') ? '7\n' : '';
      if (a[2] === 'get' && a[3] === 'kafka') return JSON.stringify({ status: { conditions: paused ? [{ type: 'ReconciliationPaused', status: 'True' }] : [] } });
      return undefined;
    },
  });
  await kube.guard();
  const fault = { kind: 'process-stop', ns: 'kafka', kafka: 'peaket', selector: 'app=purchase-svc', container: 'app' };
  const steps = [];
  await assert.rejects(kube.inject(fault, (s) => steps.push(s.op)), /운영자 멈춤/);
  assert.deepEqual(steps, ['kafka-unpause']);
  assert.equal(calls.some((c) => c.includes('kill -s')), false);
  paused = true;
  await kube.inject(fault, (s) => steps.push(s.op));
  assert.deepEqual(steps.slice(1), ['kafka-unpause', 'resume', 'resume'], '되돌릴 때 브로커를 먼저 깨운다');
  for (const d of DRILLS) if (d.fault.ns === 'kafka') assert.equal(d.fault.kafka, 'peaket', d.id);
});

test('GD-14 결제 지연은 설정이 받아들여졌는지가 아니라 부르는 쪽이 잰 시간으로 확인한다', async () => {
  const at = (seconds) => fakeCluster({ answer: (cmd, a) => (a[0] === 'get' && a[1] === '--raw' ? JSON.stringify({ status: 'success', data: { result: seconds === null ? [] : [{ metric: {}, value: [0, String(seconds)] }] } }) : undefined) }).kube;
  for (const [seconds, expected] of [[7, true], [0.2, false], [null, false]]) {
    const kube = at(seconds);
    await kube.guard();
    assert.equal((await kube.prove({ kind: 'sim-delay', ns: 'v1', ms: 6_000, proof: 'q' })).ok, expected, String(seconds));
  }
});

test('GD-15 장애 조치를 되돌릴 때 옛 주 노드가 내용을 다 받기 전에는 주소를 옮기지 않는다', async () => {
  let synced = false;
  const events = [];
  let t = 0;
  const { kube } = fakeCluster({
    deploys: { 'valkey-seat': { replicas: 1 }, 'gd-valkey-replica': { replicas: 1 } },
    kube: { now: () => t, sleep: async (ms) => { t += ms; } },
    answer(cmd, a) {
      if (cmd === 'docker') return undefined;
      if (a.includes('INFO')) return a[3].startsWith('gd-') ? 'role:master\r\n' : `role:slave\r\nmaster_link_status:${synced ? 'up' : 'down'}\r\nmaster_sync_in_progress:0\r\n`;
      if (a[2] === 'get' && a[3] === 'svc') return JSON.stringify({ spec: { selector: { 'app.kubernetes.io/name': 'gd-valkey-replica' } } });
      if (a[2] === 'patch') { events.push('switch'); return ''; }
      return undefined;
    },
  });
  await kube.guard();
  const step = { op: 'redis-failback', ns: 'v1', name: 'valkey-seat', selector: { a: 'b' }, replicas: 1 };
  await assert.rejects(kube.undo(step), /옛 주 노드 맞추기/);
  assert.deepEqual(events, []);
  synced = true;
  await kube.undo(step);
  assert.deepEqual(events, ['switch']);
});

test('GD-16 잠금·메모리·배포가 갖춰지지 않으면 빠진 것으로 알린다', async () => {
  const lockRoot = mkdtempSync(join(tmpdir(), 'gd-lock-'));
  const spec = { watch: [{ ns: 'v1', name: 'bundle' }, { ns: 'v1', name: '없는배포' }] };
  const { kube } = fakeCluster({ kube: { lockRoot, freeMemory: () => 3 * 1024 ** 3 } });
  await kube.guard();
  const missing = (await kube.preflight(spec, ENGINE_DEFAULTS)).join('\n');
  assert.match(missing, /잠금/);
  assert.match(missing, /여유 메모리가 3\.0GB/);
  assert.match(missing, /없는배포/);
  assert.match(missing, /Prometheus/);
  mkdirSync(join(lockRoot, 'docker-2'));
  writeFileSync(join(lockRoot, 'docker-2', 'owner.txt'), 'me\n시작 2026-12-24\n');
  assert.doesNotMatch((await kube.preflight({ watch: [] }, ENGINE_DEFAULTS)).join('\n'), /잠금/);
});

test('GD-17 훈련마다 아는 장애 종류를 쓰고, 일지에 적는 단계는 모두 되돌리는 법이 있다', () => {
  const { kube } = fakeCluster();
  for (const d of DRILLS) {
    assert.ok(kube.faultKinds.includes(d.fault.kind), d.id);
    assert.ok(d.alerts?.length || d.alertGap, `${d.id}: 경보가 없는 까닭이 없다`);
    assert.ok(d.minutes * 60 >= d.holdSec, d.id);
    if (d.traffic) assert.ok(d.metrics[d.traffic] && d.loadCommand, d.id);
  }
  for (const file of ['gameday-kube.mjs', 'gameday-stage.mjs']) {
    const text = readFileSync(new URL(`../runner/${file}`, import.meta.url), 'utf8');
    const written = [...text.matchAll(/journal\(\{ op: '([a-z-]+)'/g)].map((m) => m[1]);
    assert.ok(written.length > 3, file);
    for (const op of written) assert.ok(kube.undoOps.includes(op), `${file}: ${op}`);
  }
});

test('GD-18 훈련이 기대하는 경보는 정본 규칙 파일에 있고, 적어 둔 부하 명령은 실행 도구가 받는다', () => {
  const names = new Set();
  for (const f of RULE_FILES) for (const g of parseYaml(readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8')).spec.groups) for (const r of g.rules) if (r.alert) { names.add(r.alert); if (r.labels?.journey) names.add(`${r.alert}:${r.labels.journey}`); }
  const local = parseYaml(readFileSync(new URL('../../deploy/local/observability.yaml', import.meta.url), 'utf8').split(/^---$/m).find((d) => d.includes('rules.yaml: |'))).data['rules.yaml'];
  for (const g of parseYaml(local).groups) for (const r of g.rules) if (r.alert) names.add(r.alert);
  for (const d of DRILLS) {
    for (const a of d.alerts ?? []) assert.ok(names.has(a), `${d.id}: ${a}`);
    if (d.loadCommand) parseArgs(d.loadCommand.split(' ').slice(2));
  }
});

// ───────────── 무대 보강 ─────────────

const BUNDLE = {
  spec: {
    selector: { matchLabels: { 'app.kubernetes.io/name': 'bundle' } },
    template: {
      metadata: { labels: { 'app.kubernetes.io/name': 'bundle' } },
      spec: {
        volumes: [{ name: 'bundle-env', secret: { secretName: 'v1-bundle-env' } }, { name: 'seatmaps', hostPath: { path: '/x' } }],
        containers: [{ name: 'app', image: 'peaket/bundle:local', ports: [], env: [{ name: 'OTEL_SERVICE_NAME', value: 'bundle' }], readinessProbe: { httpGet: { path: '/ready', port: 'management' } } }],
      },
    },
  },
};
const ENV_FILES = Object.fromEntries(['payment-svc', 'purchase-svc', 'admission-ctrl', 'queue-svc'].map((s) => [`${s}.env`, 'PEAKET_GRPC_HOST=127.0.0.1\nKEEP=1\n']));

test('GD-20 역할별 배포는 합본의 이미지·볼륨을 물려받고 이름표·지표 포트·환경 파일은 역할 것이다', () => {
  const o = splitObjects(BUNDLE, ENV_FILES, 'nginx:local');
  assert.deepEqual(o.deployments.map((d) => d.metadata.name), [...Object.keys(SPLIT_ROLES), 'gd-router']);
  const purchase = roleDeployment(BUNDLE, 'purchase-svc').spec.template;
  assert.equal(purchase.metadata.labels['app.kubernetes.io/name'], 'purchase-svc');
  assert.equal(purchase.metadata.annotations['prometheus.io/port'], '9473');
  assert.deepEqual(purchase.spec.containers.map((c) => c.command.at(-1)), ['purchase-svc', '--hold']);
  assert.ok(purchase.spec.containers.every((c) => c.image === 'peaket/bundle:local'));
  assert.equal(purchase.spec.containers[1].readinessProbe.httpGet.port, 'hold-mgmt');
  assert.equal(purchase.spec.volumes[0].secret.secretName, 'gd-bundle-env');
  assert.equal(BUNDLE.spec.template.spec.volumes[0].secret.secretName, 'v1-bundle-env', '원본을 바꾸지 않는다');
  const env = splitEnvFiles(ENV_FILES);
  assert.match(env['payment-svc.env'], /^KEEP=1\nPEAKET_GRPC_HOST=0\.0\.0\.0\n$/);
  assert.match(env['purchase-svc.env'], /PEAKET_PAYMENT_GRPC_ADDR=payment-svc\.v1\.svc\.cluster\.local:50051/);
  assert.throws(() => splitEnvFiles({}), /환경 파일이 없다/);
  assert.match(routerConf(), /listen 8080; proxy_pass gd-queue\./);
});

test('GD-21 정본 경보 규칙은 식을 고치지 않고 싣고, 로컬에 이미 있는 것만 뺀다', () => {
  const source = { spec: { groups: [{ name: 'a', interval: '5s', rules: [{ record: 'r', expr: '1', labels: { journey: 'hold' } }, { alert: 'burn', expr: 'x > 1', labels: { journey: 'hold' } }] }] } };
  const out = gamedayRuleGroups([source], { groups: [{ rules: [{ record: 'r', expr: '1', labels: { journey: 'hold' } }] }] });
  assert.deepEqual(out, { groups: [{ name: 'gameday-a', interval: '5s', rules: [{ alert: 'burn', expr: 'x > 1', labels: { journey: 'hold' } }] }] });
});

test('GD-22 브로커 셋 무대는 복제 3·최소 동기 복제 2이고, 5분 정지 훈련은 생존 검사 여유 안이다', () => {
  const text = readFileSync(new URL('../../deploy/local/kafka.yaml', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  assert.equal(localKafkaManifest(text, 1), text);
  const [pool, kafka] = localKafkaManifest(text, 3).split(/^---$/m).map((d) => parseYaml(d));
  assert.equal(pool.spec.replicas, 3);
  assert.equal(kafka.spec.kafka.config['min.insync.replicas'], 2);
  assert.equal(kafka.spec.kafka.config['default.replication.factor'], 3);
  assert.throws(() => localKafkaManifest('replicas: 9', 3), /고칠 자리/);
  assert.throws(() => localKafkaNodes({ PEAKET_LOCAL_KAFKA_NODES: '2' }), RangeError);
  assert.equal(kafkaTopicArgs('trade.payments', 3).join(' ').includes('--replication-factor 3'), true);
  const { failureThreshold, periodSeconds } = kafka.spec.kafka.livenessProbe;
  assert.ok(failureThreshold * periodSeconds > drillOf('G-31').requires[0].seconds + 30);
});

// ───────────── 시점 복원 연습 ─────────────

const GOOD = Object.freeze({
  damage: { applied: true, ordersAfter: 0 }, primaryStopped: true, archivedThroughDamage: true,
  ordersAtBackup: 2000, expected: { orders: 2500, digest: 'd' }, restored: { orders: 2500, digest: 'd' }, recovery: { inRecovery: false, seconds: 3 },
  purge: { logged: 3, visibleBeforeReapply: 3, reapplied: 3, visibleAfterReapply: 0, ordersAfterReapply: 2500 }, writable: true, cleaned: true,
});
const withEvidence = (change) => { const e = structuredClone(GOOD); change(e); return judgePitr(e); };

test('GD-30 시점 복원은 손상·보관·대조·파기 다시 적용·정리를 모두 확인해야 통과다(V-T32)', () => {
  assert.equal(judgePitr(GOOD).verdict, '통과');
  assert.equal(judgePitr({}).verdict, '판정 못 함');
  const unsure = {
    '손상이 나지 않음': (e) => { e.damage = { applied: false, ordersAfter: 2500 }; },
    'WAL 보관을 못 봄': (e) => { delete e.archivedThroughDamage; },
    '백업 뒤 거래가 없음': (e) => { e.ordersAtBackup = 2500; },
    '복원 내용을 못 읽음': (e) => { delete e.restored; },
    '파기 뒤 시점으로 복원함': (e) => { e.purge.visibleBeforeReapply = 0; },
    '파기 기록이 없음': (e) => { e.purge.logged = 0; },
    '쓰기를 안 해 봄': (e) => { delete e.writable; },
    '정리를 못 봄': (e) => { delete e.cleaned; },
  };
  for (const [name, change] of Object.entries(unsure)) assert.equal(withEvidence(change).verdict, '판정 못 함', name);
  const wrong = {
    '주문 하나가 모자람': (e) => { e.restored.orders = 2499; }, '내용이 다름': (e) => { e.restored.digest = 'x'; },
    '파기가 덜 적용됨': (e) => { e.purge.reapplied = 2; e.purge.visibleAfterReapply = 1; }, '거래 기록까지 지움': (e) => { e.purge.ordersAfterReapply = 2400; },
    '쓰지 못함': (e) => { e.writable = false; }, '컨테이너가 남음': (e) => { e.cleaned = false; },
  };
  for (const [name, change] of Object.entries(wrong)) assert.equal(withEvidence(change).verdict, '미달', name);
});

test('GD-31 복원 연습은 자기 이름과 꼬리표가 붙은 자원만 쓰고 지우며, 네트워크·내려받기를 쓰지 않는다', () => {
  const args = runArgs({ name: 'n', runId: 'abcd', volumes: [[pitrNames('abcd').volumes.data, '/d']] }).join(' ');
  assert.match(args, /--pull never --network none/);
  assert.doesNotMatch(args, / -p /);
  assert.throws(() => runArgs({ name: 'n', runId: 'abcd', volumes: [['peaket-dev-data', '/d']] }), /볼륨이 아니다/);
  assert.throws(() => assertOwned('peaket-dev-postgres', { [PITR.label]: 'abcd' }, 'abcd'), /이름/);
  assert.throws(() => assertOwned('peaket-gd-pitr-abcd-primary', {}, 'abcd'), /꼬리표/);
  assert.throws(() => pitrNames('../x'), /실행 ID/);
  assert.throws(() => recoveryConf("2026-12-24'; drop"), /복원 시점/);
  const calls = [];
  const docker = (a) => { calls.push(a.join(' ')); return a[0] === 'ps' && calls.length < 3 ? 'peaket-dev-postgres\npeaket-gd-pitr-abcd-primary\n' : ''; };
  cleanupPitr(docker, 'abcd');
  assert.ok(calls.includes('rm -f -v peaket-gd-pitr-abcd-primary'));
  assert.equal(calls.some((c) => c.startsWith('rm') && c.includes('peaket-dev')), false);
});

test('GD-32 복원 연습이 도중에 실패해도 정리하고 통과로 적지 않는다', async () => {
  let made = new Set();
  const docker = (a) => {
    if (a[0] === 'volume' && a[1] === 'create') { made.add(a.at(-1)); return ''; }
    if (a[0] === 'volume' && a[1] === 'rm') { made.delete(a[2]); return ''; }
    if (a[0] === 'volume') return [...made].join('\n');
    if (a[0] === 'run' && a.includes('-d')) throw new Error('띄우지 못함');
    return '';
  };
  const r = await runPitr({ runId: 'abcd', docker, sleep: async () => {} });
  assert.equal(r.verdict, '판정 못 함');
  assert.match(r.reasons[0], /띄우지 못함/);
  assert.equal(made.size, 0);
  assert.equal(r.evidence.cleaned, true);
});
