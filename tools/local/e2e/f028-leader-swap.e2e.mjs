// F-02-8(OPS-300) kind 리더 교체 e2e: 기준선(⑥) → 리더 SIGKILL 뒤 새 리더·끝점 이동(⑦) → serving 중복 0·공백 한도(⑧).
// 전제: Docker 잠금 lane-obs-F-02-8을 쥔 사람이 먼저 `node tools/local/cluster.mjs f028`으로 전용 클러스터 lane-obs-f028을 올린다.
//   이 시험은 클러스터를 만들지 않는다. 클러스터·네임스페이스를 새로 만들면 기록이 무대 밖 값과 섞인다.
//   실행(저장소 뿌리): node tools/local/cluster.mjs f028
//                     node --test --test-timeout=600000 tools/local/e2e/f028-leader-swap.e2e.mjs
//                     node tools/local/cluster.mjs f028-down
// 판정(계획 docs/review/plans/F-02-8.md §5 ⑥~⑧, 정본 docs/features/queue-admission.md Q-T12·docs/observability.md G-09 기대):
//   ⑥ Lease 보유자 = role=leader 파드 하나, pod-deletion-cost=1000, admission-ctrl-control 준비된 끝점 하나(그 파드 IP),
//      일반 Service에 50061 없음, serving이 두 번 증가하고 serving_log의 최댓값이 serving과 같다.
//   ⑦ 강제 종료 뒤 옛 파드가 사라지고, 새 보유자·leaseTransitions+1·새 파드 라벨/주석·끝점이 새 IP 하나로 이동, 옛 IP 없음.
//   ⑧ 교체 동안 serving 비감소·serving_log 최댓값=serving·새 리더 첫 전진>옛 리더 마지막 전진(중복 0),
//      Lease 만료→새 리더 ≤ 5초+1초, kill→serving 재개 ≤ 15+5+1초.
// 대기(고정 대기 없음): 매 250ms 조건을 다시 읽는다. 실제 측정 값은 끝에 docs/review/measurements/F-02-8.json에 남긴다.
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
const KILL_TO_LEADER_MAX_MS = 15_000 + 5_000 + 1_000;
const EXPIRY_TO_LEADER_MAX_MS = 5_000 + 1_000;
const KILL_TO_SERVING_MAX_MS = 15_000 + 5_000 + 1_000;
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

/** 합성 회차 시드(계획 §4.4). valkey 파드의 valkey-cli로만 쓴다 */
async function seed() {
  const plan = f028Seed({ eventId: F028.eventId, nowMs: Date.now() });
  for (const c of plan.commands) await kc(['-n', NS, 'exec', 'deploy/valkey', '--', 'valkey-cli', '--raw', ...c.args]);
}

/**
 * serving과 serving_log를 한 번의 EVAL로 같은 시점에 읽는다(250ms 관측, RV-02).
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

let clusterReachable = false;
let baseline;
let swap;
let measure;
let observing = false;
let observer;
let samples = [];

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
  const l = await lease();
  const oldPod = await pod(baseline.leaderName);
  assert.equal(l.spec?.holderIdentity, baseline.leaderName, '기준선 뒤 리더가 이미 바뀌었다');
  const pre = await sample();
  assert.equal(pre.logMax, pre.serving, '교체 전 serving_log 최댓값이 serving과 다르다');

  startObserver(pre);
  const killedAt = Date.now();
  await kc(['-n', NS, 'delete', 'pod', baseline.leaderName, '--grace-period=0', '--force', '--wait=false']);
  console.log(`F028_KILL ${new Date(killedAt).toISOString()} ${baseline.leaderName} ip=${baseline.leaderIp} serving=${pre.serving}`);

  await waitFor('옛 리더 파드 종료', async () => {
    try {
      await pod(baseline.leaderName);
      return false;
    } catch {
      return true;
    }
  }, 60_000);

  const newLease = await waitFor('새 Lease 보유자', async () => {
    const got = await lease();
    return got.spec?.holderIdentity && got.spec.holderIdentity !== baseline.leaderName ? got : false;
  }, KILL_TO_LEADER_MAX_MS + 15_000);
  assert.equal(Number(newLease.spec.leaseTransitions), baseline.leaseTransitions + 1, 'leaseTransitions가 1 오르지 않았다(리더가 둘 이상 바뀌었다)');
  assert.notEqual(newLease.spec.holderIdentity, baseline.leaderName, '옛 리더가 다시 Lease를 잡았다');

  const newLeader = await waitFor('새 리더 라벨', async () => {
    const p = await pod(newLease.spec.holderIdentity);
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

  swap = { killedAt, preServing: pre.serving, oldPodName: oldPod.metadata.name, oldLease: l, newLease, newLeader, oldIp: baseline.leaderIp, newIp };
  console.log(`F028_SWAP ${JSON.stringify({ killedAt: new Date(killedAt).toISOString(), old: baseline.leaderName, new: newLease.spec.holderIdentity, oldIp: baseline.leaderIp, newIp })}`);
});

test('F028 ⑧ 교체 동안 serving 중복 0: 비감소·serving_log 최댓값=serving·새 첫 전진>옛 마지막 전진, Lease 만료→새 리더 ≤6초, kill→serving 재개 ≤21초', async () => {
  assert.ok(swap, '교체(⑦)가 없어 공백을 재지 않는다');
  const newLeaderAt = Date.parse(swap.newLease.spec.acquireTime);
  assert.ok(Number.isFinite(newLeaderAt), `새 리더 acquireTime을 읽지 못했다: ${swap.newLease.spec.acquireTime}`);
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

  // 시간: Lease 만료(마지막 갱신 + 15초)→새 리더 ≤5+1초, kill→새 리더 ≤15+5+1초, kill→serving 재개 ≤15+5+1초
  const oldLease = swap.oldLease;
  const newLease = swap.newLease;
  const oldRenewAt = Date.parse(oldLease.spec.renewTime);
  assert.ok(Number.isFinite(oldRenewAt), `옛 리더 renewTime을 읽지 못했다: ${oldLease.spec.renewTime}`);
  const leaseExpiresAt = oldRenewAt + Number(oldLease.spec.leaseDurationSeconds) * 1_000;
  const killToLeaderMs = newLeaderAt - swap.killedAt;
  const expiryToLeaderMs = newLeaderAt - leaseExpiresAt;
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
    newLeader: newLease.spec.holderIdentity,
    oldIp: swap.oldIp,
    newIp: swap.newIp,
    killedAt: new Date(swap.killedAt).toISOString(),
    newLeaderAcquireAt: new Date(newLeaderAt).toISOString(),
    oldLeaseRenewAt: new Date(oldRenewAt).toISOString(),
    leaseExpiresAt: new Date(leaseExpiresAt).toISOString(),
    killToLeaderMs,
    expiryToLeaderMs,
    killToServingResumeMs: killToServingMs,
    oldServing: oldLast,
    firstNewServing: resumed.serving,
    samples: observed.length,
    sampleIntervalMs: SAMPLE_MS,
    limitsMs: { killToLeader: KILL_TO_LEADER_MAX_MS, expiryToLeader: EXPIRY_TO_LEADER_MAX_MS, killToServing: KILL_TO_SERVING_MAX_MS },
    verdict: {
      servingNeverDecreased: true,
      servingLogEqualsServing: true,
      duplicateIncrements: 0,
      leaseTransitions: Number(newLease.spec.leaseTransitions),
    },
  };
  console.log(`F028_MEASURE ${JSON.stringify(measure)}`);
});
