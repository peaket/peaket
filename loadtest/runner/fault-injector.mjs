// F-08-9-tools-2026-12-14(HOT-480, V-T27·V-T28·P-T1): 장애 주입기와 결과 확인.
// 정본: docs/verification.md §2.5 '구성'(주입은 결과로 확인한다), V-T27·V-T28, docs/features/payment.md P-T1.
// 계획: docs/review/plans/F-08-9-tools-2026-12-14.md §2 T1, §4, §5.1.
// applied는 명령이 성공했는지가 아니라 걸린 결과(멈춘 프로세스 상태, Lease 보유자 변경, 끊긴 연결과 새 연결,
// 중계기를 지난 확인 요청)를 보고 적는다. 신호는 kind 노드에서 보낸다(컨테이너 안 1번 프로세스에는 SIGSTOP이 닿지 않는다).
// 때는 로그 글자가 아니라 부하 시작 시각에서 센다. 이 파일은 로그 파일을 읽지 않는다.
import { execFileSync } from 'node:child_process';
import { sideTasks } from './side.mjs';

const PID_RE = /^[1-9]\d*$/;
const TOXIC_KINDS = new Set(['toxic-latency', 'toxic-timeout', 'toxic-reset']);
const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LEADER_STOP_MAX_MS = 40_000;
const LEADER_HOLD_AFTER_TAKEOVER_MS = 5_000;
const DB_RECONNECT_LIMIT_MS = 10_000;
const KAFKA_RECONNECT_GRACE_MS = 10_000;

const errorText = (e) => {
  const s = e instanceof Error ? e.message : String(e ?? '');
  return s && s.trim() !== '' ? s : '알 수 없는 오류';
};

const isoTime = (v) => typeof v === 'string' && Number.isFinite(Date.parse(v));

function makeWait(sleep, abortSignal) {
  return (ms) => {
    if (abortSignal?.aborted) return Promise.reject(new Error('중단'));
    if (!abortSignal) return Promise.resolve(sleep(ms));
    return new Promise((resolve, reject) => {
      let done = false;
      const onAbort = () => {
        if (done) return;
        done = true;
        reject(new Error('중단'));
      };
      abortSignal.addEventListener('abort', onAbort, { once: true });
      Promise.resolve(sleep(ms)).then(
        () => {
          if (done) return;
          done = true;
          abortSignal.removeEventListener('abort', onAbort);
          resolve();
        },
        (e) => {
          if (done) return;
          done = true;
          abortSignal.removeEventListener('abort', onAbort);
          reject(e);
        },
      );
    });
  };
}

/**
 * V-T28 ①의 리더 정지: 리더 파드의 모든 프로세스를 STOP하고 Lease 보유자가 다른 파드로 바뀌길 기다린다.
 * 새 리더가 선 뒤 5초까지(길어도 40초) 기다렸다가 깨우고, 깨운 뒤 지표를 읽는다. 어떤 경우에도 깨운다.
 */
async function injectLeaderStop(fault, deps, result, now, wait, sleep) {
  const { pod, pids } = await resolveProcesses('leader-stop', deps);
  const proof = (result.proof = { pod, pids });
  const restartsBefore = await deps.restarts(pod);
  proof.restartsBefore = restartsBefore;
  const holderBefore = await deps.leaseHolder();
  proof.holderBefore = holderBefore ?? null;
  const stoppedAtMs = now();
  let stopAttempted = false;
  let resumed = false;
  let failure = null;
  try {
    stopAttempted = true;
    await deps.signal(pids, 'STOP');
    const statesStopped = await deps.states(pids);
    proof.statesStopped = statesStopped;
    if (!Array.isArray(statesStopped) || statesStopped.length === 0 || !statesStopped.every((s) => s === 'T')) {
      throw new Error(`리더가 멈추지 않았다(상태 ${JSON.stringify(statesStopped)})`);
    }
    const deadline = stoppedAtMs + LEADER_STOP_MAX_MS;
    let holderAfter = proof.holderBefore;
    let changed = false;
    for (;;) {
      const h = await deps.leaseHolder();
      if (h && h !== pod) {
        holderAfter = h;
        changed = true;
        break;
      }
      const t = now();
      if (t >= deadline) break;
      await wait(Math.min(250, deadline - t));
    }
    proof.holderAfter = holderAfter;
    if (!changed) throw new Error(`리더 Lease가 다른 파드로 바뀌지 않았다(보유자 ${String(holderAfter)})`);
    proof.leaderChangeMs = Math.max(0, now() - stoppedAtMs);
    const hold = Math.min(LEADER_HOLD_AFTER_TAKEOVER_MS, Math.max(0, deadline - now()));
    if (hold > 0) await wait(hold);
    await resumeProcesses(deps, pids, sleep);
    resumed = true;
    const stoppedMs = Math.max(0, now() - stoppedAtMs);
    proof.stoppedMs = stoppedMs;
    const statesResumed = await deps.states(pids);
    proof.statesResumed = statesResumed;
    if (!Array.isArray(statesResumed) || statesResumed.length === 0 || statesResumed.some((s) => s === 'T')) {
      throw new Error(`깨운 뒤에도 T가 남았다: ${JSON.stringify(statesResumed)}`);
    }
    const restartsAfter = await deps.restarts(pod);
    proof.restartsAfter = restartsAfter;
    if (restartsAfter !== restartsBefore) throw new Error(`컨테이너가 다시 떴다(${restartsBefore}→${restartsAfter})`);
    const publishedAtResume = await deps.published(pod);
    proof.publishedAtResume = publishedAtResume;
    if (typeof publishedAtResume !== 'number' || !Number.isFinite(publishedAtResume) || publishedAtResume < 0) {
      throw new Error(`옛 리더의 보낸 수 지표를 읽지 못했다: ${String(publishedAtResume)}`);
    }
    result.applied = true;
    result.evidence = `leader-stop ${pod}: 프로세스 ${pids.join(',')} 정지, 새 리더 ${holderAfter}(${proof.leaderChangeMs}ms), ${stoppedMs}ms 만에 해제`;
  } catch (e) {
    failure = e;
  } finally {
    if (stopAttempted && !resumed) {
      try {
        await resumeProcesses(deps, pids, sleep);
      } catch (e) {
        failure = failure ? new Error(`${errorText(failure)}; 깨우기 실패: ${errorText(e)}`) : e;
      }
      if (proof.stoppedMs === undefined) proof.stoppedMs = Math.max(0, now() - stoppedAtMs);
    }
  }
  if (failure) throw failure;
}

/** V-T28 ②의 Kafka 정지: 셸 아래 Java까지 같은 이름공간의 프로세스를 모두 STOP하고 계획 길이만큼 멈춘 뒤 깨운다 */
async function injectKafkaStop(fault, deps, result, now, wait, sleep) {
  const { pod, pids } = await resolveProcesses('kafka-stop', deps);
  const proof = (result.proof = { pod, pids });
  const durationMs = Math.max(0, (Number(fault.durationSeconds) || 0) * 1000);
  const restartsBefore = await deps.restarts(pod);
  proof.restartsBefore = restartsBefore;
  const partitionsBefore = await deps.kafkaPartitions();
  proof.partitionsBefore = partitionsBefore;
  const stoppedAtMs = now();
  let stopAttempted = false;
  let resumed = false;
  let failure = null;
  try {
    stopAttempted = true;
    await deps.signal(pids, 'STOP');
    const statesStopped = await deps.states(pids);
    proof.statesStopped = statesStopped;
    if (!Array.isArray(statesStopped) || statesStopped.length === 0 || !statesStopped.every((s) => s === 'T')) {
      throw new Error(`Kafka 프로세스가 모두 멈추지 않았다(상태 ${JSON.stringify(statesStopped)})`);
    }
    const wakeAt = stoppedAtMs + durationMs;
    const waitMs = wakeAt - now();
    if (waitMs > 0) await wait(waitMs);
    await resumeProcesses(deps, pids, sleep);
    resumed = true;
    const stoppedMs = Math.max(0, now() - stoppedAtMs);
    proof.stoppedMs = stoppedMs;
    const statesResumed = await deps.states(pids);
    proof.statesResumed = statesResumed;
    if (!Array.isArray(statesResumed) || statesResumed.length === 0 || statesResumed.some((s) => s === 'T')) {
      throw new Error(`깨운 뒤에도 T가 남았다: ${JSON.stringify(statesResumed)}`);
    }
    let reconnected = false;
    const reconnectDeadline = now() + KAFKA_RECONNECT_GRACE_MS;
    for (;;) {
      reconnected = (await deps.kafkaConnects()) === true;
      if (reconnected) break;
      const t = now();
      if (t >= reconnectDeadline) break;
      await wait(Math.min(500, reconnectDeadline - t));
    }
    proof.reconnected = reconnected;
    if (!reconnected) throw new Error('깨운 뒤 Kafka에 다시 연결되지 않았다');
    const partitionsAfter = await deps.kafkaPartitions();
    proof.partitionsAfter = partitionsAfter;
    if (!Number.isInteger(partitionsAfter) || partitionsAfter <= 0 || partitionsAfter !== partitionsBefore) {
      throw new Error(`토픽 파티션 수가 그대로가 아니다(${partitionsBefore}→${partitionsAfter})`);
    }
    const restartsAfter = await deps.restarts(pod);
    proof.restartsAfter = restartsAfter;
    if (restartsAfter !== restartsBefore) throw new Error(`컨테이너가 다시 떴다(${restartsBefore}→${restartsAfter})`);
    if (Math.abs(stoppedMs - durationMs) > 1_000) throw new Error(`멈춘 시간이 계획과 다르다: ${stoppedMs}ms(계획 ${durationMs}ms)`);
    result.applied = true;
    result.evidence = `kafka-stop ${pod}: 프로세스 ${pids.join(',')} ${stoppedMs}ms 정지 후 재연결, 파티션 ${partitionsAfter}`;
  } catch (e) {
    failure = e;
  } finally {
    if (stopAttempted && !resumed) {
      try {
        await resumeProcesses(deps, pids, sleep);
      } catch (e) {
        failure = failure ? new Error(`${errorText(failure)}; 깨우기 실패: ${errorText(e)}`) : e;
      }
      if (proof.stoppedMs === undefined) proof.stoppedMs = Math.max(0, now() - stoppedAtMs);
    }
  }
  if (failure) throw failure;
}

/** V-T28 ③의 DB 연결 끊기: 끊은 연결이 1개 이상이고 10초 안에 같은 역할의 새 연결이 생겨야 한다 */
async function injectDbCut(fault, deps, result, now, wait) {
  const cutAtMs = now();
  const rawCut = await deps.cutConnections();
  const cutConnections = Number(rawCut);
  result.proof = { cutConnections: Number.isFinite(cutConnections) ? cutConnections : null };
  if (!Number.isFinite(cutConnections) || cutConnections < 1) {
    throw new Error(`끊은 연결이 없다: ${String(rawCut)}`);
  }
  let reconnectMs = null;
  const deadline = cutAtMs + DB_RECONNECT_LIMIT_MS;
  for (;;) {
    const n = Number(await deps.newConnections());
    if (Number.isFinite(n) && n > 0) {
      reconnectMs = Math.max(0, now() - cutAtMs);
      break;
    }
    const t = now();
    if (t >= deadline) break;
    await wait(Math.min(250, deadline - t));
  }
  result.proof.reconnectMs = reconnectMs;
  if (reconnectMs === null) throw new Error('10초 안에 같은 역할의 새 연결이 생기지 않았다');
  if (reconnectMs > DB_RECONNECT_LIMIT_MS) throw new Error(`다시 붙기까지 ${reconnectMs}ms`);
  result.applied = true;
  result.evidence = `db-cut: 연결 ${cutConnections}개를 끊고 ${reconnectMs}ms 만에 다시 붙었다`;
}

/** P-T1의 Toxiproxy 장애: 제어 API에 항목이 읽히고 중계기를 지난 확인 요청이 그만큼 늦거나 실패해야 하며, 푼 뒤 정상이어야 한다 */
async function injectToxic(fault, deps, result, now, wait) {
  if (!fault.toxic || typeof fault.toxic !== 'object') throw new Error('Toxiproxy 독소 계획이 없다');
  const toxic = deps.toxic;
  if (!toxic || typeof toxic.add !== 'function' || typeof toxic.read !== 'function' || typeof toxic.remove !== 'function' || typeof toxic.probe !== 'function') {
    throw new Error('Toxiproxy 제어 창구가 없다');
  }
  const name = fault.kind;
  const proof = (result.proof = { read: null, before: null, during: null, after: null });
  const startedAtMs = now();
  const durationMs = Math.max(0, (Number(fault.durationSeconds) || 0) * 1000);
  let added = false;
  let failure = null;
  try {
    proof.before = normalizeProbe(await toxic.probe());
    await toxic.add(name, fault.toxic);
    added = true;
    proof.read = await toxic.read(name);
    proof.during = normalizeProbe(await toxic.probe());
    const duringProblems = toxicProblems(proof, fault.toxic, { includeAfter: false });
    if (duringProblems.length === 0) {
      const remain = startedAtMs + durationMs - now();
      if (remain > 0) await wait(remain);
    }
  } catch (e) {
    failure = e;
  } finally {
    if (added) {
      try {
        await toxic.remove(name);
      } catch (e) {
        failure = failure ? new Error(`${errorText(failure)}; 독소 제거 실패: ${errorText(e)}`) : e;
      }
    }
  }
  if (failure) throw failure;
  proof.after = normalizeProbe(await toxic.probe());
  const problems = toxicProblems(proof, fault.toxic);
  if (problems.length > 0) throw new Error(problems.join('; '));
  result.applied = true;
  result.evidence = `${fault.kind}: 중계기를 지난 확인 요청이 장애를 보였고 푼 뒤 정상이다`;
}

async function resolveProcesses(kind, deps) {
  const target = await deps.target(kind);
  if (!target || !target.pod || !target.containerId) throw new Error(`${kind}: 대상 파드·컨테이너가 없다`);
  const rawPid = String((await deps.pidOf(target.containerId)) ?? '');
  if (!PID_RE.test(rawPid)) throw new Error(`${kind}: 프로세스 번호가 [1-9]\\d*가 아니다: ${JSON.stringify(rawPid)}`);
  const rawList = await deps.pidsOf(rawPid);
  if (!Array.isArray(rawList) || rawList.length === 0) throw new Error(`${kind}: 같은 프로세스 이름공간에 프로세스가 없다`);
  const pids = rawList.map((p) => String(p ?? ''));
  if (!pids.every((p) => PID_RE.test(p))) throw new Error(`${kind}: 프로세스 목록에 [1-9]\\d*가 아닌 값이 있다: ${JSON.stringify(rawList)}`);
  return { pod: String(target.pod), pids };
}

async function resumeProcesses(deps, pids, sleep) {
  let last;
  for (let i = 0; i < 3; i++) {
    try {
      await deps.signal(pids, 'CONT');
      return;
    } catch (e) {
      last = e;
      if (i < 2) await sleep(100);
    }
  }
  throw last ?? new Error('깨우기 실패');
}

/**
 * 장애 하나를 주입하고 결과를 기록 하나로 돌려준다. 던지지 않는다(실패도 applied: false와 evidence로 낸다).
 * 멈춘 프로세스는 확인 도중에 실패해도 어떤 경우에도 깨운다.
 */
export async function injectFault(fault, deps = {}) {
  const now = typeof deps.now === 'function' ? deps.now : Date.now;
  const sleep = typeof deps.sleep === 'function' ? deps.sleep : defaultSleep;
  let startedAtMs;
  try {
    startedAtMs = Number(now());
    if (!Number.isFinite(startedAtMs)) startedAtMs = Date.now();
  } catch {
    startedAtMs = Date.now();
  }
  const result = {
    kind: fault?.kind,
    atSecond: fault?.atSecond,
    durationSeconds: Number.isFinite(fault?.durationSeconds) ? fault.durationSeconds : 0,
    startedAt: new Date(startedAtMs).toISOString(),
    endedAt: new Date(startedAtMs).toISOString(),
    applied: false,
    evidence: '',
  };
  const wait = makeWait(sleep, deps.abortSignal);
  try {
    if (!fault || typeof fault !== 'object' || typeof fault.kind !== 'string') throw new Error('장애 계획이 없다');
    if (fault.kind === 'leader-stop') await injectLeaderStop(fault, deps, result, now, wait, sleep);
    else if (fault.kind === 'kafka-stop') await injectKafkaStop(fault, deps, result, now, wait, sleep);
    else if (fault.kind === 'db-cut') await injectDbCut(fault, deps, result, now, wait);
    else if (TOXIC_KINDS.has(fault.kind)) await injectToxic(fault, deps, result, now, wait);
    else throw new Error(`모르는 장애 종류: ${fault.kind}`);
  } catch (e) {
    result.applied = false;
    const msg = errorText(e);
    result.evidence = result.evidence ? `${result.evidence}; ${msg}` : msg;
  }
  let endedAtMs;
  try {
    endedAtMs = Number(now());
    if (!Number.isFinite(endedAtMs)) endedAtMs = startedAtMs;
  } catch {
    endedAtMs = startedAtMs;
  }
  result.endedAt = new Date(endedAtMs).toISOString();
  return result;
}

/**
 * 장애 계획을 부하 시작 시각(startMs) 기준으로 예약해 실제로 주입한다. 하나가 실패해도 다음 주입은 예정대로 한다.
 * 로그 글자를 읽지 않고 부하 시작 시각에서 센다. deps.signal이 있으면 중단할 때 예약을 취소하고 멈춘 프로세스를 깨운다.
 */
export async function scheduleFaults(plan, startMs, deps = {}) {
  if (!Array.isArray(plan)) throw new RangeError('장애 계획이 배열이 아니다');
  if (typeof startMs !== 'number' || !Number.isFinite(startMs)) throw new RangeError(`부하 시작 시각이 유한한 수가 아니다: ${startMs}`);
  const now = typeof deps.now === 'function' ? deps.now : Date.now;
  const sleep = typeof deps.sleep === 'function' ? deps.sleep : defaultSleep;
  const failureRecord = (fault, why) => {
    const t = new Date(typeof now === 'function' ? Number(now()) || Date.now() : Date.now()).toISOString();
    return {
      kind: fault?.kind,
      atSecond: fault?.atSecond,
      durationSeconds: Number.isFinite(fault?.durationSeconds) ? fault.durationSeconds : 0,
      startedAt: t,
      endedAt: t,
      applied: false,
      evidence: why,
    };
  };
  const abortSignal = deps.abortSignal;
  if (abortSignal?.aborted) return plan.map((f) => failureRecord(f, '예약 전에 중단됐다'));
  const tasks = sideTasks(startMs, { now, sleep });
  const results = plan.map(() => null);
  const onAbort = () => tasks.cancel();
  if (abortSignal) abortSignal.addEventListener('abort', onAbort, { once: true });
  plan.forEach((fault, i) => {
    const atSecond = Number(fault?.atSecond);
    if (!Number.isFinite(atSecond) || atSecond < 0) {
      results[i] = failureRecord(fault, `예약 시각이 0 이상 수가 아니다: ${String(fault?.atSecond)}`);
      return;
    }
    tasks.at(atSecond, async () => {
      try {
        results[i] = await injectFault(fault, deps);
      } catch (e) {
        results[i] = failureRecord(fault, errorText(e));
      }
    });
  });
  await tasks.settle();
  if (abortSignal) abortSignal.removeEventListener('abort', onAbort);
  return results.map((r, i) => r ?? failureRecord(plan[i], '예약 전에 중단됐다'));
}

function normalizeProbe(v) {
  if (!v || typeof v !== 'object') return { ok: false, ms: null, error: '결과 없음' };
  const ms = typeof v.ms === 'number' && Number.isFinite(v.ms) ? v.ms : null;
  const error = v.error === undefined || v.error === null ? null : String(v.error);
  return { ok: v.ok === true, ms, error };
}

const isProbeOk = (p) => Boolean(p && p.ok === true);

/** Toxiproxy 증거의 조건 검사(주입기와 판정이 같은 규칙을 쓴다) */
function toxicProblems(proof, expectedToxic, { includeAfter = true } = {}) {
  const problems = [];
  if (!proof || typeof proof !== 'object') return ['증거가 없다'];
  const expected = expectedToxic && typeof expectedToxic === 'object' ? expectedToxic : null;
  if (!proof.read || typeof proof.read !== 'object') problems.push('제어 API에서 항목을 읽지 못했다');
  else if (expected?.type && proof.read.type !== expected.type) problems.push(`제어 API 항목 종류가 ${expected.type}가 아니다: ${String(proof.read.type)}`);
  const before = proof.before;
  if (!isProbeOk(before)) problems.push('장애를 걸기 전 확인 요청이 정상이 아니다');
  const during = proof.during;
  if (!during || typeof during !== 'object') problems.push('장애 중 확인 요청 결과가 없다');
  else if (expected?.type === 'latency') {
    const latency = Number(expected.attributes?.latency ?? 0);
    const ms = Number(during.ms);
    if (during.ok !== true) problems.push(`지연 확인 요청이 실패했다: ${String(during.error ?? '')}`);
    else if (!(Number.isFinite(ms) && ms >= latency)) problems.push(`확인 요청 지연(${String(during.ms)}ms)이 계획 ${latency}ms보다 작다`);
    else {
      const baseMs = Number(before?.ms);
      if (Number.isFinite(baseMs) && !(ms - baseMs >= Math.max(0, latency) / 2)) problems.push('걸기 전보다 확인 요청이 그만큼 늦어지지 않았다');
    }
  } else if (during.ok !== false) problems.push('시간 초과·끊김 확인 요청이 실패하지 않았다');
  if (includeAfter) {
    const after = proof.after;
    if (!isProbeOk(after)) problems.push('장애를 푼 뒤 확인 요청이 정상이 아니다');
    else if (expected?.type === 'latency') {
      const latency = Number(expected.attributes?.latency ?? 0);
      const afterMs = Number(after.ms);
      const beforeMs = Number(before?.ms);
      if (Number.isFinite(afterMs) && Number.isFinite(beforeMs) && latency > 0 && afterMs - beforeMs >= latency / 2) problems.push('장애를 푼 뒤에도 지연이 남았다');
    }
  }
  return problems;
}

function proofProblemsFor(kind, record, expected) {
  const proof = record.proof;
  const prefix = (msg) => `${kind}: ${msg}`;
  if (!proof || typeof proof !== 'object') return [prefix('증거(proof)가 없다')];
  if (kind === 'leader-stop') {
    const out = [];
    if (typeof proof.pod !== 'string' || proof.pod === '') out.push('파드 이름이 없다');
    if (!Array.isArray(proof.statesStopped) || proof.statesStopped.length === 0 || !proof.statesStopped.every((s) => s === 'T')) out.push('멈춘 상태가 모두 T가 아니다');
    if (!Array.isArray(proof.statesResumed) || proof.statesResumed.length === 0 || proof.statesResumed.some((s) => s === 'T')) out.push('깨운 뒤 상태가 T다');
    if (typeof proof.holderAfter !== 'string' || proof.holderAfter === '' || proof.holderAfter === proof.pod) out.push('Lease 보유자가 다른 파드로 바뀌지 않았다');
    if (typeof proof.leaderChangeMs !== 'number' || !Number.isFinite(proof.leaderChangeMs) || proof.leaderChangeMs < 0) out.push('leaderChangeMs가 없다');
    if (!Number.isInteger(proof.restartsBefore) || !Number.isInteger(proof.restartsAfter) || proof.restartsAfter !== proof.restartsBefore) out.push('컨테이너 재시작 수가 같지 않다');
    if (typeof proof.stoppedMs !== 'number' || !Number.isFinite(proof.stoppedMs) || proof.stoppedMs < 0) out.push('stoppedMs가 없다');
    if (typeof proof.publishedAtResume !== 'number' || !Number.isFinite(proof.publishedAtResume) || proof.publishedAtResume < 0) out.push('publishedAtResume가 없다');
    return out.map(prefix);
  }
  if (kind === 'kafka-stop') {
    const out = [];
    if (!Array.isArray(proof.statesStopped) || proof.statesStopped.length === 0 || !proof.statesStopped.every((s) => s === 'T')) out.push('멈춘 상태가 모두 T가 아니다');
    if (!Array.isArray(proof.statesResumed) || proof.statesResumed.length === 0 || proof.statesResumed.some((s) => s === 'T')) out.push('깨운 뒤 상태가 T다');
    if (proof.reconnected !== true) out.push('깨운 뒤 Kafka에 다시 연결되지 않았다');
    if (!Number.isInteger(proof.restartsBefore) || !Number.isInteger(proof.restartsAfter) || proof.restartsAfter !== proof.restartsBefore) out.push('컨테이너 재시작 수가 같지 않다');
    if (!Number.isInteger(proof.partitionsBefore) || !Number.isInteger(proof.partitionsAfter) || proof.partitionsBefore !== proof.partitionsAfter || proof.partitionsAfter <= 0) out.push('토픽 파티션 수가 그대로가 아니다');
    const expectedMs = Number(expected?.durationSeconds ?? record.durationSeconds ?? 0) * 1000;
    if (typeof proof.stoppedMs !== 'number' || !Number.isFinite(proof.stoppedMs) || proof.stoppedMs < 0) out.push('멈춘 시간이 없다');
    else if (Math.abs(proof.stoppedMs - expectedMs) > 1_000) out.push(`멈춘 시간이 계획과 다르다(${proof.stoppedMs}ms, 계획 ${expectedMs}ms)`);
    return out.map(prefix);
  }
  if (kind === 'db-cut') {
    const out = [];
    if (!Number.isInteger(proof.cutConnections) || proof.cutConnections < 1) out.push('끊은 연결이 1개 미만이다');
    if (typeof proof.reconnectMs !== 'number' || !Number.isFinite(proof.reconnectMs) || proof.reconnectMs < 0 || proof.reconnectMs > 10_000) out.push('10초 안에 새 연결이 생기지 않았다');
    return out.map(prefix);
  }
  if (TOXIC_KINDS.has(kind)) {
    return toxicProblems(proof, expected?.toxic ?? record.toxic ?? null).map(prefix);
  }
  return [prefix('모르는 장애 종류다')];
}

/**
 * 주입 기록 판정: 계획과 기록이 같은지(종류·시각·길이·applied·증거·ISO)와 applied가 참일 때 proof가 조건과 맞는지 본다.
 * @returns {{ ok: boolean, problems: string[] }}
 */
export function judgeInjection(records, plan) {
  const problems = [];
  if (!Array.isArray(records)) return { ok: false, problems: ['기록이 배열이 아니다'] };
  if (!Array.isArray(plan) || plan.length === 0) return { ok: false, problems: ['장애 계획이 비었다'] };
  const expectedKinds = new Set();
  for (const p of plan) {
    if (!p || typeof p.kind !== 'string' || p.kind === '') problems.push('계획에 종류가 없는 줄이 있다');
    else if (expectedKinds.has(p.kind)) problems.push(`계획에 같은 종류가 두 번 있다: ${p.kind}`);
    else expectedKinds.add(p.kind);
  }
  const byKind = new Map();
  for (const r of records) {
    if (!r || typeof r.kind !== 'string' || r.kind === '') {
      problems.push('종류가 없는 기록이 있다');
      continue;
    }
    if (!expectedKinds.has(r.kind)) problems.push(`계획에 없는 기록 종류: ${r.kind}`);
    if (!byKind.has(r.kind)) byKind.set(r.kind, []);
    byKind.get(r.kind).push(r);
  }
  for (const [kind, rows] of byKind) if (rows.length !== 1) problems.push(`${kind}: 기록이 ${rows.length}개다(한 번이어야 한다)`);
  for (const expected of plan) {
    if (!expected || typeof expected.kind !== 'string' || expected.kind === '') continue;
    const kind = expected.kind;
    const rows = byKind.get(kind) ?? [];
    if (rows.length === 0) {
      problems.push(`${kind}: 기록이 없다`);
      continue;
    }
    if (rows.length > 1) continue;
    const r = rows[0];
    if (r.applied !== true) problems.push(`${kind}: 적용되지 않았다(applied가 참이 아니다)`);
    if (typeof r.evidence !== 'string' || r.evidence.trim() === '') problems.push(`${kind}: 증거가 비었다`);
    if (r.atSecond !== expected.atSecond) problems.push(`${kind}: atSecond ${r.atSecond} != ${expected.atSecond}`);
    if (r.durationSeconds !== expected.durationSeconds) problems.push(`${kind}: durationSeconds ${r.durationSeconds} != ${expected.durationSeconds}`);
    if (!isoTime(r.startedAt) || !isoTime(r.endedAt)) problems.push(`${kind}: 시작·끝 시각이 ISO가 아니다`);
    if (r.applied === true || r.proof !== undefined) {
      for (const msg of proofProblemsFor(kind, r, expected)) problems.push(msg);
    }
  }
  return { ok: problems.length === 0, problems };
}

/**
 * 부하 전 확인: 릴레이 2개와 리더 1개, crictl 응답, 제어 API(Toxiproxy를 쓸 때만), Kafka 생존 검사가 60초 이상 견뎌야 한다.
 * 하나라도 아니면 부하를 걸지 않는다(ok: false).
 */
export async function faultPreflight(deps = {}) {
  const problems = [];
  let pods;
  try {
    pods = await deps.relayPods();
  } catch (e) {
    problems.push(`릴레이 파드를 읽지 못했다: ${errorText(e)}`);
  }
  if (pods !== undefined) {
    if (!Array.isArray(pods)) problems.push('릴레이 파드 목록이 배열이 아니다');
    else {
      if (pods.length !== 2) problems.push(`릴레이 파드가 2개가 아니다: ${pods.length}개`);
      let leaders = 0;
      for (const pod of pods) {
        try {
          const m = await deps.leaderMetric(pod);
          if (m === 1) leaders += 1;
          else if (m !== 0) problems.push(`리더 지표를 읽지 못했다: ${pod}(${String(m)})`);
        } catch (e) {
          problems.push(`리더 지표를 읽지 못했다: ${pod}: ${errorText(e)}`);
        }
      }
      if (leaders !== 1) problems.push(`리더가 1개가 아니다: ${leaders}개`);
    }
  }
  if (typeof deps.nodeReady !== 'function') problems.push('crictl 확인 함수가 없다');
  else {
    try {
      if ((await deps.nodeReady()) === false) problems.push('crictl이 준비되지 않았다');
    } catch (e) {
      problems.push(`crictl 확인 실패: ${errorText(e)}`);
    }
  }
  if (typeof deps.kafkaToleranceSeconds !== 'function') problems.push('Kafka 생존 검사 여유를 읽는 함수가 없다');
  else {
    try {
      const t = await deps.kafkaToleranceSeconds();
      if (typeof t !== 'number' || !Number.isFinite(t) || t < 60) problems.push(`Kafka 생존 검사 여유가 60초 미만이다: ${String(t)}`);
    } catch (e) {
      problems.push(`Kafka 생존 검사 여유를 읽지 못했다: ${errorText(e)}`);
    }
  }
  if (typeof deps.toxicReady === 'function') {
    try {
      if ((await deps.toxicReady()) === false) problems.push('Toxiproxy 제어 API가 준비되지 않았다');
    } catch (e) {
      problems.push(`Toxiproxy 제어 API 확인 실패: ${errorText(e)}`);
    }
  }
  return { ok: problems.length === 0, problems };
}

/** P-T1의 Toxiproxy 장애 셋(20·45·70초에 한 번씩, 각 10초) */
export function toxicPlan() {
  return [
    { kind: 'toxic-latency', atSecond: 20, durationSeconds: 10, toxic: { type: 'latency', attributes: { latency: 700, jitter: 0 } } },
    { kind: 'toxic-timeout', atSecond: 45, durationSeconds: 10, toxic: { type: 'timeout', attributes: { timeout: 400 } } },
    { kind: 'toxic-reset', atSecond: 70, durationSeconds: 10, toxic: { type: 'reset_peer', attributes: { timeout: 0 } } },
  ];
}

/**
 * 실제 Toxiproxy HTTP 제어 API(토큰 인증)를 쓰는 toxic deps. 확인 요청은 probeUrl을 실제로 지나가야 한다.
 * @param {{ control: string, token: string, proxy: string, probeUrl: string, probeTimeoutMs?: number, probeHeaders?: Record<string, string> }} o
 */
export function toxicDeps({ control, token, proxy, probeUrl, probeTimeoutMs = 5_000, probeHeaders = {} } = {}) {
  for (const [k, v] of Object.entries({ control, token, proxy, probeUrl })) {
    if (typeof v !== 'string' || v === '') throw new RangeError(`Toxiproxy 설정 ${k}이 없다`);
  }
  const base = control.replace(/\/+$/, '');
  const headers = { authorization: `Bearer ${token}` };
  const toxicsUrl = (name) => `${base}/proxies/${encodeURIComponent(proxy)}/toxics${name === undefined ? '' : `/${encodeURIComponent(name)}`}`;
  const request = (method, url, body) =>
    fetch(url, {
      method,
      headers: { ...headers, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const toxic = {
    async add(name, t) {
      const r = await request('POST', toxicsUrl(), { name, type: t?.type, attributes: t?.attributes ?? {} });
      if (!r.ok) throw new Error(`Toxiproxy toxic 추가 실패: HTTP ${r.status}`);
      await r.text().catch(() => '');
    },
    async read(name) {
      const r = await request('GET', toxicsUrl(name));
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(`Toxiproxy toxic 조회 실패: HTTP ${r.status}`);
      return r.json();
    },
    async remove(name) {
      const r = await request('DELETE', toxicsUrl(name));
      if (r.status === 404) return;
      if (!r.ok) throw new Error(`Toxiproxy toxic 제거 실패: HTTP ${r.status}`);
    },
    async probe() {
      const started = performance.now();
      try {
        const r = await fetch(probeUrl, { signal: AbortSignal.timeout(probeTimeoutMs), cache: 'no-store', headers: probeHeaders });
        await r.text().catch(() => '');
        if (!r.ok) return { ok: false, ms: performance.now() - started, error: `HTTP ${r.status}` };
        return { ok: true, ms: performance.now() - started, error: null };
      } catch (e) {
        return { ok: false, ms: performance.now() - started, error: String(e?.cause?.code ?? e?.code ?? e?.name ?? e?.message ?? 'error') };
      }
    },
  };
  return { toxic };
}

/**
 * kind 노드에서 컨테이너의 프로세스를 찾고 멈추거나 깨우는 도구. onNode는 노드 안에서 명령을 돌려 표준 출력을 준다(동기·비동기 모두 된다).
 * Game Day 훈련(gameday-kube.mjs)도 같은 것을 쓴다.
 */
export function nodeProcessTools(onNode) {
  return {
    async pidOf(containerId) {
      const id = String(containerId);
      if (!/^[0-9a-f]{8,}$/i.test(id)) return '';
      const out = await onNode(['crictl', 'inspect', id]);
      const start = out.indexOf('{');
      if (start < 0) return '';
      const info = JSON.parse(out.slice(start));
      const pid = Number(info?.info?.pid ?? info?.status?.pid ?? info?.pid);
      return Number.isInteger(pid) && pid > 0 ? String(pid) : '';
    },
    async pidsOf(pid) {
      const p = String(pid);
      if (!PID_RE.test(p)) return [];
      const script = `ns=$(readlink /proc/"$1"/ns/pid 2>/dev/null) || exit 1
for d in /proc/[0-9]*; do
  q=\${d#/proc/}
  [ "$(readlink "$d"/ns/pid 2>/dev/null)" = "$ns" ] && printf '%s\\n' "$q"
done
# 마지막 [ 조건이 거짓이면 for 문의 종료 코드가 1이 된다. 찾은 목록이 stdout에 있으므로 0으로 끝낸다
exit 0`;
      const out = await onNode(['sh', '-c', script, 'sh', p]);
      return out
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean)
        .sort((a, b) => Number(a) - Number(b));
    },
    async signal(pids, sig) {
      if (sig !== 'STOP' && sig !== 'CONT') throw new Error(`모르는 신호: ${sig}`);
      if (!Array.isArray(pids) || pids.length === 0) throw new Error('신호를 보낼 프로세스 목록이 비었다');
      const list = pids.map((p) => String(p ?? ''));
      if (!list.every((p) => PID_RE.test(p))) throw new Error(`프로세스 번호가 [1-9]\\d*가 아니다: ${JSON.stringify(pids)}`);
      const script = `sig="$1"; shift; for p in "$@"; do kill -s "$sig" "$p" || exit 1; done`;
      await onNode(['sh', '-c', script, 'sh', sig, ...list]);
    },
    async states(pids) {
      if (!Array.isArray(pids) || pids.length === 0) return [];
      const list = pids.map((p) => String(p ?? ''));
      if (!list.every((p) => PID_RE.test(p))) return list.map(() => 'X');
      const script = `for p in "$@"; do
  s=$(cat /proc/"$p"/stat 2>/dev/null) || { printf 'X\\n'; continue; }
  s="\${s##*) }"
  printf '%s\\n' "\${s%% *}"
done`;
      const out = await onNode(['sh', '-c', script, 'sh', ...list]);
      return out.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n').map((s) => s.trim() || 'X');
    },
  };
}

/**
 * kind 무대의 실제 deps. 신호는 kind 노드 컨테이너에서 crictl inspect로 컨테이너의 노드 쪽 프로세스 번호를 찾고,
 * 같은 프로세스 이름공간의 프로세스를 모두 찾아 보낸다(Kafka는 셸 아래 Java가 따로 있다).
 * 설정: { relay: { namespace, lease, selector, service, container? }, kafka: { namespace, pod, container, topic }, db: { query, role } }
 */
export async function kindFaultDeps(config = {}) {
  const { relay = {}, kafka = {}, db = {} } = config;
  const { CLUSTER, kubectl } = await import('../../tools/local/cluster.mjs');
  const kc = (args, o = {}) => kubectl(args, { quiet: true, timeout: 120_000, maxBuffer: 1 << 30, ...o });
  const nodeName = `${CLUSTER}-control-plane`;
  const onNode = (args, o = {}) =>
    execFileSync('docker', ['exec', nodeName, ...args], { encoding: 'utf8', maxBuffer: 1 << 28, timeout: 120_000, env: { ...process.env, MSYS_NO_PATHCONV: '1' }, ...o });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const relayContainer = relay.container ?? 'relay';
  const kafkaContainer = kafka.container ?? 'kafka';
  const podStatus = async (ns, pod) => {
    const json = JSON.parse(await kc(['-n', ns, 'get', 'pod', pod, '-o', 'json']));
    return json.status?.containerStatuses ?? [];
  };
  const containerIdOf = async (ns, pod, container) => {
    const statuses = await podStatus(ns, pod);
    const st = statuses.find((x) => x.name === container);
    const raw = String(st?.containerID ?? '');
    const id = raw.replace(/^[a-z0-9-]+:\/\//, '');
    if (!/^[0-9a-f]{8,}$/i.test(id)) throw new Error(`컨테이너 ID를 찾지 못했다: ${ns}/${pod}/${container}(${raw})`);
    return id;
  };
  const leaseHolder = async () => {
    if (!relay.namespace || !relay.lease) throw new Error('릴레이 Lease 설정이 없다');
    return (await kc(['-n', relay.namespace, 'get', 'lease', relay.lease, '-o', 'jsonpath={.spec.holderIdentity}'])).trim();
  };
  const published = async (pod) => {
    const code = "fetch('http://127.0.0.1:9464/metrics').then(r=>r.text()).then(t=>process.stdout.write(t))";
    const service = relay.service ?? '';
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const text = await kc(['-n', relay.namespace, 'exec', pod, '--', 'node', '-e', code]);
        const line = text.split(/\r?\n/).find((l) => l.startsWith('outbox_relay_published_total{') && (!service || l.includes(`service="${service}"`)));
        const m = line ? /\}\s+([0-9.eE+-]+)\s*$/.exec(line) : null;
        const n = m ? Number(m[1]) : NaN;
        if (Number.isFinite(n)) return n;
      } catch {
        // 다시 읽는다
      }
      if (attempt < 2) await sleep(300);
    }
    return null;
  };
  const kafkaArgs = (script, args) => [
    '-n', kafka.namespace, 'exec', kafka.pod, '-c', kafkaContainer, '--',
    'env', 'KAFKA_HEAP_OPTS=-Xms32m -Xmx96m', script, '--bootstrap-server', 'localhost:9092', ...args,
  ];
  const role = String(db.role ?? '');
  const roleSql = () => {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(role)) throw new Error(`DB 역할 이름이 틀렸다: ${role}`);
    if (typeof db.query !== 'function') throw new Error('DB 조회 함수가 없다');
    return role;
  };
  const queryNumber = async (sqlText) => {
    const out = await db.query(sqlText);
    const first = String(out ?? '').trim().split(/\s+/)[0];
    const n = Number(first);
    return Number.isFinite(n) ? n : 0;
  };
  return {
    now: Date.now,
    sleep,
    async target(kind) {
      if (kind === 'kafka-stop') {
        if (!kafka.namespace || !kafka.pod) throw new Error('Kafka 대상 설정이 없다');
        return { pod: kafka.pod, containerId: await containerIdOf(kafka.namespace, kafka.pod, kafkaContainer) };
      }
      if (kind === 'leader-stop') {
        const holder = await leaseHolder();
        if (!holder) throw new Error('릴레이 Lease 보유자가 없다');
        if (!relay.namespace) throw new Error('릴레이 네임스페이스 설정이 없다');
        return { pod: holder, containerId: await containerIdOf(relay.namespace, holder, relayContainer) };
      }
      throw new Error(`모르는 대상 종류: ${kind}`);
    },
    ...nodeProcessTools(onNode),
    async restarts(pod) {
      if (!relay.namespace && !kafka.namespace) throw new Error('파드 네임스페이스 설정이 없다');
      const isKafka = pod === kafka.pod;
      const ns = isKafka ? kafka.namespace : relay.namespace;
      const container = isKafka ? kafkaContainer : relayContainer;
      const statuses = await podStatus(ns, pod);
      const st = statuses.find((x) => x.name === container) ?? statuses[0];
      return Number.isInteger(st?.restartCount) ? st.restartCount : Number(st?.restartCount ?? 0);
    },
    async leaseHolder() {
      return leaseHolder();
    },
    published,
    async kafkaConnects() {
      try {
        await kc(kafkaArgs('bin/kafka-topics.sh', ['--list']), { timeout: 30_000 });
        return true;
      } catch {
        return false;
      }
    },
    async kafkaPartitions() {
      const out = await kc(kafkaArgs('bin/kafka-topics.sh', ['--describe', '--topic', kafka.topic]));
      const m = /PartitionCount:\s*(\d+)/.exec(out);
      if (m) return Number(m[1]);
      const lines = out.split(/\r?\n/).filter((l) => /^\s*Partition:\s*\d+/.test(l));
      if (lines.length > 0) return lines.length;
      throw new Error('토픽 파티션 수를 읽지 못했다');
    },
    async cutConnections() {
      const r = roleSql();
      return queryNumber(
        `select count(*) filter (where ok) from (select pg_terminate_backend(pid) as ok from pg_stat_activity where usename = '${r}' and pid <> pg_backend_pid()) t`,
      );
    },
    async newConnections() {
      const r = roleSql();
      return queryNumber(`select count(*) from pg_stat_activity where usename = '${r}'`);
    },
  };
}
