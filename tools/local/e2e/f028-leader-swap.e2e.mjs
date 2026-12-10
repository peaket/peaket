// F-02-8(OPS-300) kind 리더 교체 e2e: 기준선(⑥) → 리더 SIGKILL 뒤 새 리더·끝점 이동(⑦) → serving 중복 0·공백 한도(⑧).
// 전제: Docker 잠금 lane-obs-F-02-8을 쥔 사람이 먼저 `node tools/local/cluster.mjs f028`으로 전용 클러스터 lane-obs-f028을 올린다.
//   이 시험은 클러스터를 만들지 않는다. 클러스터·네임스페이스를 새로 만들면 기록이 무대 밖 값과 섞인다.
//   실행(저장소 뿌리): node tools/local/cluster.mjs f028
//                     node --test --test-timeout=600000 tools/local/e2e/f028-leader-swap.e2e.mjs
//                     node tools/local/cluster.mjs f028-down
// 판정(계획 docs/review/plans/F-02-8.md §5 ⑥~⑧, 정본 docs/features/queue-admission.md Q-T12·docs/observability.md G-09 기대):
//   ⑥ Lease 보유자 = role=leader 파드 하나, pod-deletion-cost=1000, admission-ctrl-control 준비된 끝점 하나(그 파드 IP),
//      일반 Service에 50061 없음, serving이 두 번 증가하고 serving_log의 최댓값이 serving과 같다.
//   ⑦ 파드 안 프로세스에 SIGKILL(pidof node kill -9)한 뒤 옛 파드가 사라지고, 새 보유자·leaseTransitions+1·새 파드 라벨/주석·끝점이 새 IP 하나로 이동, 옛 IP 없음. 킬 뒤 옛 보유자의 Lease 갱신 0.
//   ⑧ 교체 동안 serving 비감소·serving_log 최댓값=serving·새 리더 첫 전진>옛 리더 마지막 전진(중복 0),
//      마지막 갱신+Lease 기간(15초) 기준 만료→새 리더 첫 관측 ≤ 11초, kill→serving 재개 ≤ 27초.
//   F028K ⑤(RV-04): ⑥~⑧ 뒤에 킬 경로가 exec인지 단언한다. force-0 삭제로 폴백하면 ⑥~⑧이 green이어도 실패한다.
// 대기(고정 대기 없음): 표본 사이 목표 250ms로 조건을 다시 읽고, kubectl 왕복이 더해진 실제 간격을 측정 파일에 남긴다.
// 이 시험은 실제 AWS·게이트웨이·Kafka를 부르지 않는다. 합성 회차 f028-swap만 심는다.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { F028, f028Seed } from '../f028-objects.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const KUBECONFIG_FILE = join(REPO, '.cache', 'peaket-tools', 'kubeconfig-lane-obs-f028');
// cluster.mjs는 import 시 process.argv[2]로 demo 명령을 가른다. 이 파일은 demo로 시작하지 않으므로
// 클러스터·kubeconfig를 먼저 정하고 동적 import해 고정 판 kubectl 헬퍼를 그대로 쓴다.
process.env.PEAKET_CLUSTER = F028.cluster;
process.env.PEAKET_KUBECONFIG = KUBECONFIG_FILE;
const { kubectl, KUBECONFIG } = await import('../cluster.mjs');

const NS = F028.namespace;
const DEPLOYMENT = 'admission-ctrl';
const LEASE = 'admission-ctrl';
const CONTROL_SERVICE = 'admission-ctrl-control';
const CONTROL_PORT = F028.controlPort;
const MAIN_SERVICE = 'admission-ctrl';
const DELETE_COST = 'controller.kubernetes.io/pod-deletion-cost';
const KUBECTL_TIMEOUT_MS = 60_000;
const WAIT_MS = 30_000;
// 도전자(LeaseElector)는 마지막 갱신을 최대 5초 늦게 관측하고(client-go 관측), 5초 재시도 주기로 다시 시도한다.
// kill→새 리더는 Lease 15 + 관측 5 + 재시도 5 + 1초, Lease 만료(마지막 갱신 + 15초)→새 리더는 관측 5 + 재시도 5 + 1초로 잰다.
const KILL_TO_LEADER_MAX_MS = 15_000 + 5_000 + 5_000 + 1_000;
const EXPIRY_TO_LEADER_MAX_MS = 5_000 + 5_000 + 1_000;
const KILL_TO_SERVING_MAX_MS = KILL_TO_LEADER_MAX_MS + 1_000;
/** 표본 사이 쉬는 목표 간격. kubectl 왕복이 더해져 실제 간격은 더 길다(측정에 실제 간격을 남긴다) */
const SAMPLE_MS = 250;

const servingKey = `q:{event:${F028.eventId}}:serving`;
const servingLogKey = `q:{event:${F028.eventId}}:serving_log`;
/** serving과 serving_log를 같은 시점에 읽는 Lua(RV-02). valkey는 TICK_LUA 하나에서 두 값을 함께 쓰므로 한 번의 EVAL로 읽어야 한다 */
const SAMPLE_LUA =
  "local s=redis.call('GET',KEYS[1]); local z=redis.call('ZRANGE',KEYS[2],0,-1,'WITHSCORES'); local m=nil; for i=2,#z,2 do local v=tonumber(z[i]); if v and (not m or v>m) then m=v end end; return {s or '', m and tostring(m) or ''}";

const kc = (args, o = {}) => kubectl(args, { timeout: KUBECTL_TIMEOUT_MS, quiet: true, ...o });
const kcText = async (args, o = {}) => String(await kc(args, o)).trim();
const kcJson = async (args, o = {}) => JSON.parse(await kc(args, o));

async function waitFor(what, fn, timeoutMs = WAIT_MS) {
  const deadline = Date.now() + timeoutMs;
  let last = '아직 조건을 못 봤다';
  for (;;) {
    try {
      const v = await fn();
      if (v) return v;
      last = '조건이 거짓';
    } catch (e) {
      last = String(e?.stderr ?? e?.message ?? e).trim();
    }
    if (Date.now() >= deadline) throw new Error(`${what} 시간 초과(${timeoutMs}ms): ${last}`);
    await sleep(SAMPLE_MS);
  }
}

const pod = (name) => kcJson(['-n', NS, 'get', 'pod', name, '-o', 'json']);
const lease = () => kcJson(['-n', NS, 'get', 'lease', LEASE, '-o', 'json']);
const deployment = () => kcJson(['-n', NS, 'get', 'deployment', DEPLOYMENT, '-o', 'json']);
const service = (name) => kcJson(['-n', NS, 'get', 'service', name, '-o', 'json']);

/** 삭제 중(terminating) 파드는 빼고 지금 살아 있는 admission-ctrl 파드 */
async function pods() {
  const list = await kcJson(['-n', NS, 'get', 'pods', '-l', 'app.kubernetes.io/name=admission-ctrl', '-o', 'json']);
  return (list.items ?? []).filter((p) => !p.metadata?.deletionTimestamp);
}

async function leaderPods() {
  return (await pods()).filter((p) => p.metadata?.labels?.role === 'leader');
}

/** admission-ctrl-control Service의 EndpointSlice에서 준비된(ready) 주소 */
async function readyAddresses() {
  const list = await kcJson(['-n', NS, 'get', 'endpointslice', '-l', `kubernetes.io/service-name=${CONTROL_SERVICE}`, '-o', 'json']);
  return (list.items ?? []).flatMap((s) => (s.endpoints ?? []).filter((e) => e.conditions?.ready === true).flatMap((e) => e.addresses ?? []));
}

/** 준비되지 않은 끝점까지 포함한 모든 주소(옛 리더 IP가 남았는지) */
async function allAddresses() {
  const list = await kcJson(['-n', NS, 'get', 'endpointslice', '-l', `kubernetes.io/service-name=${CONTROL_SERVICE}`, '-o', 'json']);
  return (list.items ?? []).flatMap((s) => (s.endpoints ?? []).flatMap((e) => e.addresses ?? []));
}

const DAY_MS = 86_400_000;
/** valkey 파드에서 valkey-cli를 부른다(시드·관측). 키는 인자로만 넘겨 셸 인용 문제를 피한다 */
async function valkey(args, o = {}) {
  return String(await kc(['-n', NS, 'exec', 'deploy/valkey', '--', 'valkey-cli', '--raw', ...args], { timeout: 30_000, ...o }));
}

/** 합성 회차 시드(계획 §4.4). valkey 파드의 valkey-cli로만 쓴다 */
async function seed() {
  const plan = f028Seed({ eventId: F028.eventId, nowMs: Date.now() });
  for (const c of plan.commands) await valkey(c.args);
  // f028Seed는 events에 회차를 마지막에 노출한다. 그 사이 리더의 RB-05가 epoch(node) 없이 42만 개를 건너뛰어
  // serving이 seq에 붙는 경합이 있었다. 회차를 다시 숨기고 epoch(node=standalone)·seq를 원자적으로 심은 뒤 노출한다.
  const ev = `q:{event:${F028.eventId}}`;
  await valkey(['ZREM', 'q:{admission}:events', F028.eventId]);
  await valkey(['DEL', `${ev}:serving`, `${ev}:serving_log`, `${ev}:skipped`, `${ev}:seq`, `${ev}:leader`, `${ev}:ctl`, `${ev}:epoch`, `${ev}:calls`, `${ev}:call_req`, `${ev}:slots`, `${ev}:removed`, `${ev}:soon`, `${ev}:soon_at`, `${ev}:soon_first`]);
  await valkey(['HSET', `${ev}:epoch`, 'node', 'standalone']);
  await valkey(['SET', `${ev}:seq`, '100000']);
  await valkey(['ZADD', 'q:{admission}:events', String(plan.nowMs + 2 * DAY_MS), F028.eventId]);
}

/**
 * serving과 serving_log를 한 번의 EVAL로 같은 시점에 읽는다(표본 사이 목표 250ms, RV-02).
 * 반환은 [serving, serving_log의 최댓값] 두 줄이다(없으면 빈 줄). 서로 다른 두 호출 사이의 전진이 끼어
 * logMax > serving이 되는 거짓 실패를 막는다. [멤버(초), 점수(serving)] 모양은 leader-store.int.test.ts Q-T10과 같다.
 */
async function sample() {
  const out = String(
    await kc(['-n', NS, 'exec', 'deploy/valkey', '--', 'valkey-cli', '--raw', 'EVAL', SAMPLE_LUA, '2', servingKey, servingLogKey], { timeout: 30_000 }),
  );
  const lines = out.replace(/\r/g, '').split('\n').map((x) => x.trim());
  const serving = Number(lines[0] || '0');
  const logMax = lines[1] === undefined || lines[1] === '' ? null : Number(lines[1]);
  assert.ok(Number.isInteger(serving) && serving >= 0, `serving을 읽지 못했다: ${JSON.stringify(out)}`);
  assert.ok(logMax === null || (Number.isInteger(logMax) && logMax >= 0), `serving_log 최댓값을 읽지 못했다: ${JSON.stringify(out)}`);
  return { at: Date.now(), serving, logMax };
}

/** Lease 하나를 표본으로 읽는다. renewTime은 옛 리더가 쓴 시각(마이크로초)이라 kill 시각과 직접 견줄 수 있다 */
async function leaseSample() {
  const l = await lease();
  return {
    at: Date.now(),
    holder: String(l.spec?.holderIdentity ?? ''),
    renewAtMs: Date.parse(l.spec?.renewTime ?? ''),
    acquireAtMs: Date.parse(l.spec?.acquireTime ?? ''),
    transitions: Number(l.spec?.leaseTransitions ?? 0),
    durationMs: Number(l.spec?.leaseDurationSeconds ?? 0) * 1_000,
  };
}

/** 표본 시각 사이의 실제 간격(ms). sleep(250)에 kubectl 왕복이 더해진 값을 숨기지 않는다(IR-14) */
function intervalStats(times) {
  const gaps = [];
  for (let i = 1; i < times.length; i += 1) gaps.push(times[i] - times[i - 1]);
  if (gaps.length === 0) return null;
  const sorted = [...gaps].sort((a, b) => a - b);
  const sum = gaps.reduce((a, b) => a + b, 0);
  return {
    count: gaps.length,
    minMs: sorted[0],
    medianMs: sorted[Math.floor(sorted.length / 2)],
    meanMs: Math.round(sum / gaps.length),
    maxMs: sorted[sorted.length - 1],
  };
}

let clusterReachable = false;
let baseline;
let swap;
let measure;
let observing = false;
let observer;
let samples = [];
let observingLease = false;
let leaseObserver;
let leaseSamples = [];

function startObserver(initial) {
  samples = [initial];
  observing = true;
  observer = (async () => {
    while (observing) {
      try {
        samples.push(await sample());
      } catch {
        // kubectl exec 한 번이 실패해도 다음 바퀴에 다시 본다(끝나고 실패 수를 따로 세지 않는다)
      }
      await sleep(SAMPLE_MS);
    }
  })();
}

async function stopObserver() {
  if (!observing) return;
  observing = false;
  await observer;
  observer = undefined;
}

function startLeaseObserver(initial) {
  leaseSamples = [initial];
  observingLease = true;
  leaseObserver = (async () => {
    while (observingLease) {
      try {
        leaseSamples.push(await leaseSample());
      } catch {
        // 다음 바퀴에 다시 본다
      }
      await sleep(SAMPLE_MS);
    }
  })();
}

async function stopLeaseObserver() {
  if (!observingLease) return;
  observingLease = false;
  await leaseObserver;
  leaseObserver = undefined;
}

before(async () => {
  assert.ok(existsSync(KUBECONFIG_FILE), `kubeconfig가 없다: ${KUBECONFIG_FILE}. Docker 잠금 안에서 node tools/local/cluster.mjs f028을 먼저 실행한다`);
  assert.equal(resolve(KUBECONFIG), resolve(KUBECONFIG_FILE), `cluster.mjs가 다른 kubeconfig를 쓴다: ${KUBECONFIG}`);
  const context = await kcText(['config', 'current-context']);
  assert.match(context, new RegExp(F028.cluster.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), `현재 context가 ${F028.cluster}가 아니다: ${context}`);
  clusterReachable = true;

  await kc(['-n', NS, 'rollout', 'status', 'deploy/valkey', '--timeout=300s']);
  await kc(['-n', NS, 'rollout', 'status', `deploy/${DEPLOYMENT}`, '--timeout=300s']);
  await waitFor('admission-ctrl 3복제 준비', async () => Number((await deployment()).status?.readyReplicas ?? 0) >= 3, 300_000);

  await seed();
  // 리더 주기가 합성 회차를 집어 serving을 올릴 때까지(일정 캐시 1초·주기 200ms)
  await waitFor('합성 회차 serving 시작', async () => (await sample()).serving > 0, 60_000);
});

after(async () => {
  await stopLeaseObserver();
  await stopObserver();
  if (!measure) return;
  const file = join(REPO, 'docs', 'review', 'measurements', 'F-02-8.json');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(measure, null, 2)}\n`);
  console.log(`F028 측정 값을 남겼다: docs/review/measurements/F-02-8.json`);
});

test('F028 ⑥ 기준선: Lease 보유자=role=leader 파드 하나, pod-deletion-cost 1000, 끝점 하나(그 IP), 일반 Service에 50061 없음, serving 두 번 증가', async () => {
  assert.equal(clusterReachable, true, '클러스터에 닿지 못했다');
  const l = await waitFor('Lease 보유자', async () => {
    const got = await lease();
    return got.spec?.holderIdentity ? got : false;
  });
  const leaders = await leaderPods();
  assert.equal(leaders.length, 1, `role=leader 파드가 하나가 아니다(${leaders.map((p) => p.metadata.name).join(', ')})`);
  const leader = leaders[0];
  assert.equal(l.spec.holderIdentity, leader.metadata.name, 'Lease 보유자와 role=leader 파드가 다르다');
  assert.equal(String(l.spec.leaseDurationSeconds), '15', 'Lease 기간 15초');
  assert.equal(leader.metadata.annotations?.[DELETE_COST], '1000', '리더 파드의 pod-deletion-cost가 1000이 아니다');
  assert.equal(leader.metadata.labels?.role, 'leader', '리더 파드에 role=leader 라벨이 없다');

  // 리더 전용 Service는 헤드리스·포트 50061이고 role=leader를 고른다
  const control = await service(CONTROL_SERVICE);
  assert.equal(control.spec?.clusterIP, 'None', `${CONTROL_SERVICE}가 헤드리스가 아니다`);
  assert.deepEqual(
    (control.spec?.ports ?? []).map((p) => ({ name: p.name, port: Number(p.port), targetPort: p.targetPort })),
    [{ name: 'control', port: CONTROL_PORT, targetPort: 'control' }],
    `${CONTROL_SERVICE} 포트`,
  );
  assert.equal(control.spec?.selector?.role, 'leader', `${CONTROL_SERVICE}가 role=leader를 고르지 않는다`);

  // 끝점은 리더 파드 IP 하나다
  const leaderIp = leader.status?.podIP;
  assert.match(String(leaderIp), /^\d+\.\d+\.\d+\.\d+$/, '리더 파드 IP를 읽지 못했다');
  const eps = await waitFor('리더 끝점 하나', async () => {
    const a = await readyAddresses();
    return a.length === 1 && a[0] === leaderIp ? a : false;
  });
  assert.deepEqual(eps, [leaderIp], '끝점이 리더 파드 IP 하나가 아니다');

  // 일반 Service에는 제어 포트가 없다(제어는 <서비스>-control로만)
  const main = await service(MAIN_SERVICE);
  assert.equal((main.spec?.ports ?? []).some((p) => Number(p.port) === CONTROL_PORT || p.name === 'control'), false, `${MAIN_SERVICE} 일반 Service에 제어 포트가 있다`);

  // serving 두 번 증가 + serving_log 최댓값 = serving
  const first = await waitFor('serving 첫 증가', async () => {
    const s = await sample();
    return s.serving > 0 ? s : false;
  });
  const second = await waitFor('serving 두 번째 증가', async () => {
    const s = await sample();
    return s.serving > first.serving ? s : false;
  });
  assert.ok(second.serving > first.serving, `serving이 두 번 증가하지 않았다(${first.serving} → ${second.serving})`);
  assert.equal(second.logMax, second.serving, 'serving_log의 최댓값이 serving과 다르다');

  baseline = { leaderName: leader.metadata.name, leaderIp, serving: second.serving, leaseTransitions: Number(l.spec.leaseTransitions ?? 0) };
  console.log(`F028_BASELINE ${JSON.stringify(baseline)}`);
});

test('F028 ⑦ 리더 SIGKILL: 옛 파드가 사라지고 새 보유자·leaseTransitions+1·새 라벨/주석·끝점이 새 IP 하나로 이동한다', async () => {
  assert.ok(baseline, '기준선(⑥)이 없어 교체를 시작하지 않는다');
  const firstLease = await leaseSample();
  assert.equal(firstLease.holder, baseline.leaderName, '기준선 뒤 리더가 이미 바뀌었다');
  const oldPod = await pod(baseline.leaderName);
  const pre = await sample();
  assert.equal(pre.logMax, pre.serving, '교체 전 serving_log 최댓값이 serving과 다르다');

  startObserver(pre);
  startLeaseObserver(firstLease);
  // 마지막 갱신을 놓치지 않게 킬 직전에 한 번 더 읽는다(관측기는 계속 돈다)
  leaseSamples.push(await leaseSample());

  // IR-15: force-0 삭제만 먼저 하면 API 객체가 먼저 사라져 exec할 수 없고, kubelet이 컨테이너를 마저 끝내는 동안
  // 옛 프로세스가 Lease를 한 번 더 갱신했다(3회 중 1회). 그래서 ① 삭제 표시(grace 60)로 파드를 Terminating으로 만들어
  // Deployment의 재시작을 막고, ② 아직 있는 파드에 exec kill로 node를 즉시 죽인 뒤, ③ force-0 삭제로 객체를 지운다.
  // killedAt은 exec 킬이 끝난 시각(프로세스가 더 이상 갱신할 수 없는 시점)이다.
  const deletedAt = Date.now();
  await kc(['-n', NS, 'delete', 'pod', baseline.leaderName, '--grace-period=60', '--wait=false']);
  let killPath = 'delete';
  let killError;
  try {
    await kc(['-n', NS, 'exec', baseline.leaderName, '--', 'sh', '-c', 'p=$(pidof node); test -n "$p"; kill -9 $p'], { timeout: 15_000 });
    killPath = 'exec';
  } catch (e) {
    killError = String(e?.stderr ?? e?.message ?? e).trim();
  }
  let killedAt;
  if (killPath === 'exec') {
    killedAt = Date.now();
    await kc(['-n', NS, 'delete', 'pod', baseline.leaderName, '--grace-period=0', '--force', '--wait=false']);
  } else {
    // exec가 실패하면 force-0 삭제로 컨테이너를 강제 종료하고 파드 gone을 확인해야 한다(남아 있으면 실패)
    await kc(['-n', NS, 'delete', 'pod', baseline.leaderName, '--grace-period=0', '--force', '--wait=false']);
    await waitFor('옛 리더 파드 종료', async () => {
      try {
        await pod(baseline.leaderName);
        return false;
      } catch {
        return true;
      }
    }, 60_000);
    killedAt = Date.now();
  }
  // F-02-8 RV-04: exec 킬이 실패해 force-0 삭제로 폴백하면 측정이 SIGKILL 교체가 아니다(IR-15가 지적한 경합을 재현하지 못한다).
  // 폴백 분기·로그는 남기되(진단용) 시험은 초록으로 통과시키지 않는다.
  assert.equal(killPath, 'exec', `exec 킬이 실패해 force-0 삭제로 폴백했다(측정이 SIGKILL 교체가 아니다): ${killError ?? '이유 없음'}`);
  // 두 경로 모두 파드 객체가 gone인지 다시 확인한다(재시작한 같은 이름 파드가 없어야 한다)
  await waitFor('옛 리더 파드 gone', async () => {
    try {
      await pod(baseline.leaderName);
      return false;
    } catch {
      return true;
    }
  }, 60_000);
  console.log(`F028_KILL ${new Date(killedAt).toISOString()} ${baseline.leaderName} ip=${baseline.leaderIp} serving=${pre.serving} delete=${new Date(deletedAt).toISOString()} path=${killPath} exec=${killError ?? 'ok'}`);

  const newLeaderSample = await waitFor('새 Lease 보유자', async () => {
    const hits = leaseSamples.filter((s) => s.holder && s.holder !== baseline.leaderName).sort((a, b) => a.at - b.at);
    if (hits[0]) return hits[0];
    const s = await leaseSample();
    leaseSamples.push(s);
    return s.holder && s.holder !== baseline.leaderName ? s : false;
  }, KILL_TO_LEADER_MAX_MS + 15_000);
  assert.equal(newLeaderSample.transitions, baseline.leaseTransitions + 1, 'leaseTransitions가 1 오르지 않았다(리더가 둘 이상 바뀌었다)');
  assert.notEqual(newLeaderSample.holder, baseline.leaderName, '옛 리더가 다시 Lease를 잡았다');
  assert.notEqual(newLeaderSample.holder, oldPod.metadata.name, '옛 파드 이름이 새 보유자로 다시 나타났다(재시작)');

  const newLeader = await waitFor('새 리더 라벨', async () => {
    const p = await pod(newLeaderSample.holder);
    return p.metadata?.labels?.role === 'leader' ? p : false;
  });
  assert.equal(newLeader.metadata.annotations?.[DELETE_COST], '1000', '새 리더 파드의 pod-deletion-cost가 1000이 아니다');
  const newIp = newLeader.status?.podIP;
  assert.match(String(newIp), /^\d+\.\d+\.\d+\.\d+$/, '새 리더 파드 IP를 읽지 못했다');
  assert.notEqual(newIp, baseline.leaderIp, '새 리더 IP가 옛 리더와 같다');

  const leaders = await leaderPods();
  assert.deepEqual(leaders.map((p) => p.metadata.name), [newLeader.metadata.name], `role=leader 파드가 하나가 아니다(${leaders.map((p) => p.metadata.name).join(', ')})`);

  await waitFor('끝점 이동', async () => {
    const a = await readyAddresses();
    return a.length === 1 && a[0] === newIp;
  });
  const allNow = await allAddresses();
  assert.equal(allNow.includes(baseline.leaderIp), false, '옛 리더 IP가 끝점에 남았다');
  assert.deepEqual(await readyAddresses(), [newIp], '준비된 끝점이 새 리더 IP 하나가 아니다');

  await stopLeaseObserver();
  const leaseObserved = [...leaseSamples].sort((a, b) => a.at - b.at);
  // IR-12: SIGKILL 뒤에도 옛 보유자의 renewTime이 그대로인지(킬 뒤 갱신 0)
  const oldAfterKill = leaseObserved.filter((s) => s.at > killedAt && s.holder === baseline.leaderName);
  assert.ok(oldAfterKill.length > 0, '킬 뒤 옛 보유자 Lease 표본이 없다');
  const renewedAfterKill = oldAfterKill.filter((s) => Number.isFinite(s.renewAtMs) && s.renewAtMs > killedAt);
  assert.equal(renewedAfterKill.length, 0, `SIGKILL 뒤 같은 파드 이름이 Lease를 갱신했다(${renewedAfterKill.map((s) => new Date(s.renewAtMs).toISOString()).join(', ')})`);
  // 재시작이 없음을 한 번 더 드러낸다: 옛 파드 객체가 gone이고 새 리더가 다른 파드다
  let oldPodStillThere = false;
  try {
    await pod(baseline.leaderName);
    oldPodStillThere = true;
  } catch {
    // gone이 정상
  }
  assert.equal(oldPodStillThere, false, `옛 리더 파드 ${baseline.leaderName}가 아직 있다(재시작 경합)`);
  assert.notEqual(newLeader.metadata.name, oldPod.metadata.name, '새 리더가 옛 파드 이름 그대로다');
  // IR-11: 마지막 갱신은 킬 전에 쓴 renewTime 가운데 최댓값이다(⑦ 시작의 낡은 Lease가 아니다)
  const oldRenewals = leaseObserved.filter((s) => s.holder === baseline.leaderName && Number.isFinite(s.renewAtMs) && s.renewAtMs <= killedAt).map((s) => s.renewAtMs);
  assert.ok(oldRenewals.length > 0, '옛 리더의 renewTime 표본이 없다');
  const lastRenewAt = Math.max(...oldRenewals);
  const leaseDurationMs = newLeaderSample.durationMs;
  assert.ok(Number.isInteger(leaseDurationMs) && leaseDurationMs > 0, `Lease 기간을 읽지 못했다: ${leaseDurationMs}`);
  assert.ok(Number.isFinite(newLeaderSample.acquireAtMs), `새 리더 acquireTime을 읽지 못했다: ${newLeaderSample.acquireAtMs}`);

  swap = {
    killedAt,
    killPath,
    killError: killError ?? null,
    deletedAt,
    preServing: pre.serving,
    oldPodName: oldPod.metadata.name,
    newLease: newLeaderSample,
    newLeader,
    oldIp: baseline.leaderIp,
    newIp,
    leaseObserved,
    lastRenewAt,
    leaseDurationMs,
    leaseExpiresAt: lastRenewAt + leaseDurationMs,
    newLeaderObservedAt: newLeaderSample.at,
    newLeaderAcquireAt: newLeaderSample.acquireAtMs,
    oldAfterKillSamples: oldAfterKill.length,
    oldRenewAfterKill: renewedAfterKill.length,
  };
  console.log(
    `F028_SWAP ${JSON.stringify({ killedAt: new Date(killedAt).toISOString(), old: baseline.leaderName, new: newLeaderSample.holder, oldIp: baseline.leaderIp, newIp, lastRenewAt: new Date(lastRenewAt).toISOString(), newLeaderObservedAt: new Date(newLeaderSample.at).toISOString() })}`,
  );
});

test('F028 ⑧ 교체 동안 serving 중복 0: 비감소·serving_log 최댓값=serving·새 첫 전진>옛 마지막 전진, Lease 만료→새 리더 ≤11초, kill→serving 재개 ≤27초', async () => {
  assert.ok(swap, '교체(⑦)가 없어 공백을 재지 않는다');
  const newLeaderAt = swap.newLeaderAcquireAt;
  assert.ok(Number.isFinite(newLeaderAt), `새 리더 acquireTime을 읽지 못했다: ${newLeaderAt}`);
  // 옛 리더의 마지막 전진: kill 전에 관측한 값과 새 리더가 잡기 전까지의 관측값 가운데 최댓값
  const oldLast = Math.max(swap.preServing, ...samples.filter((s) => s.at <= newLeaderAt).map((s) => s.serving));
  // 재개는 관측기 표본에서만 기다린다(수동 표본을 따로 만들지 않는다, RV-03). 처음 잡힌 전진 표본을 resumed로 쓴다
  const resumed = await waitFor('serving 재개', async () => {
    const hits = samples.filter((s) => s.at > newLeaderAt && s.serving > oldLast).sort((a, b) => a.at - b.at);
    return hits[0] ?? false;
  }, KILL_TO_SERVING_MAX_MS + 15_000);
  await stopObserver();
  const observed = [...samples].sort((a, b) => a.at - b.at);

  // ① 관측한 serving이 줄지 않는다
  for (let i = 1; i < observed.length; i += 1) {
    assert.ok(observed[i].serving >= observed[i - 1].serving, `serving이 줄었다(${observed[i - 1].serving} → ${observed[i].serving}, ${new Date(observed[i].at).toISOString()})`);
  }
  // ② serving_log의 최댓값이 매 관측의 serving과 같다
  for (const s of observed) assert.equal(s.logMax, s.serving, `serving_log 최댓값이 serving과 다르다(${new Date(s.at).toISOString()})`);
  // ③ 새 리더의 첫 전진 표본 하나가 옛 리더의 마지막 전진보다 크다(같은 번호를 다시 세지 않는다)
  const after = observed.filter((s) => s.at > newLeaderAt && s.serving > oldLast);
  assert.ok(after.length > 0, '교체 뒤 serving이 오른 관측이 없다');
  assert.equal(after[0], resumed, '관측기가 잡은 첫 전진 표본과 재개 표본이 같은 사건이 아니다');
  assert.equal(after[0].serving, resumed.serving, '처음 관측한 새 전진과 재개 값이 다르다');
  assert.ok(resumed.serving > oldLast, `새 리더 첫 전진(${resumed.serving})이 옛 리더 마지막(${oldLast})보다 크지 않다`);

  // 시간: Lease 만료(마지막 갱신 + 15초)→새 리더 첫 관측 ≤ 관측 5 + 재시도 5 + 1초,
  // kill→새 리더 ≤ Lease 15 + 관측 5 + 재시도 5 + 1초, kill→serving 재개 ≤ kill→새 리더 + 1초
  const killToLeaderMs = newLeaderAt - swap.killedAt;
  const expiryToLeaderMs = swap.newLeaderObservedAt - swap.leaseExpiresAt;
  const killToServingMs = resumed.at - swap.killedAt;
  assert.ok(killToLeaderMs >= 0, `새 리더 acquireTime이 kill보다 이르다(${killToLeaderMs}ms)`);
  assert.ok(killToLeaderMs <= KILL_TO_LEADER_MAX_MS, `kill→새 리더 ${killToLeaderMs}ms > ${KILL_TO_LEADER_MAX_MS}ms`);
  assert.ok(expiryToLeaderMs >= -1_000, `새 리더가 Lease 만료보다 1초 넘게 먼저 잡았다(${expiryToLeaderMs}ms)`);
  assert.ok(expiryToLeaderMs <= EXPIRY_TO_LEADER_MAX_MS, `Lease 만료→새 리더 ${expiryToLeaderMs}ms > ${EXPIRY_TO_LEADER_MAX_MS}ms`);
  assert.ok(killToServingMs <= KILL_TO_SERVING_MAX_MS, `kill→serving 재개 ${killToServingMs}ms > ${KILL_TO_SERVING_MAX_MS}ms`);

  measure = {
    batch: 'F-02-8',
    ranAt: new Date().toISOString(),
    cluster: F028.cluster,
    namespace: NS,
    eventId: F028.eventId,
    oldLeader: baseline.leaderName,
    newLeader: swap.newLease.holder,
    oldIp: swap.oldIp,
    newIp: swap.newIp,
    killedAt: new Date(swap.killedAt).toISOString(),
    deletedAt: new Date(swap.deletedAt).toISOString(),
    killPath: swap.killPath,
    killError: swap.killError,
    newLeaderFirstObservedAt: new Date(swap.newLeaderObservedAt).toISOString(),
    newLeaderAcquireAt: new Date(newLeaderAt).toISOString(),
    lastRenewAt: new Date(swap.lastRenewAt).toISOString(),
    leaseDurationMs: swap.leaseDurationMs,
    leaseExpiresAt: new Date(swap.leaseExpiresAt).toISOString(),
    killToLeaderMs,
    expiryToLeaderMs,
    killToServingResumeMs: killToServingMs,
    oldServing: oldLast,
    firstNewServing: resumed.serving,
    samples: observed.length,
    sampleSleepMs: SAMPLE_MS,
    sampleIntervalsMs: intervalStats(observed.map((s) => s.at)),
    leaseSamples: swap.leaseObserved.length,
    leaseSampleIntervalsMs: intervalStats(swap.leaseObserved.map((s) => s.at)),
    oldAfterKillSamples: swap.oldAfterKillSamples,
    oldRenewAfterKill: swap.oldRenewAfterKill,
    limitsMs: { killToLeader: KILL_TO_LEADER_MAX_MS, expiryToLeader: EXPIRY_TO_LEADER_MAX_MS, killToServing: KILL_TO_SERVING_MAX_MS },
    verdict: {
      servingNeverDecreased: true,
      servingLogEqualsServing: true,
      duplicateIncrements: 0,
      oldRenewAfterKill: swap.oldRenewAfterKill,
      leaseTransitions: swap.newLease.transitions,
    },
  };
  console.log(`F028_MEASURE ${JSON.stringify(measure)}`);
});

// ★ RV-04(plan §4.4): exec 킬 경로가 아니면(force-0 삭제로 폴백하면) ⑥~⑧이 green이어도 이 시험은 실패한다.
// force-0 삭제는 프로세스를 실제로 죽이지 않아 옛 보유자가 Lease를 한 번 더 갱신할 수 있다(IR-12). 그래서 킬 경로를 따로 고정한다.
test('F028K ⑤ RV-04: 리더 파드 안 프로세스를 exec로 SIGKILL한 경로만 통과한다(force 삭제 폴백이면 실패)', () => {
  assert.ok(swap, '교체(⑦)가 없어 킬 경로를 확인하지 못했다');
  assert.equal(
    swap.killPath,
    'exec',
    `exec 킬이 아니라 force 삭제로 폴백했다(RV-04). killError=${swap.killError ?? '(없음)'}. D-T31·Q-T12를 약화하지 않는다`,
  );
  assert.equal(swap.killError, null, `exec 킬이 성공했는데 killError가 남았다: ${swap.killError}`);
  assert.ok(measure, '측정(⑧)이 없어 측정 JSON의 killPath를 확인하지 못했다');
  assert.equal(measure.killPath, 'exec', '측정 JSON(docs/review/measurements/F-02-8.json)의 killPath가 exec가 아니다');
  assert.equal(measure.killError, null, `측정 JSON의 killError가 남았다: ${measure.killError}`);
});
