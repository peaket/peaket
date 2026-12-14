// F089T 시험의 재료: 멈추고 깨울 수 있는 가짜 무대와 저절로 흐르는 가상 시계(계획 docs/review/plans/F-08-9-tools-2026-12-14.md §2 T1).
// 가짜는 '명령이 성공했다'와 '정말 걸렸다'를 따로 정한다. 주입기가 무엇을 보고 applied를 적는지 가리려고다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
export const text = (...p) => readFileSync(join(ROOT, ...p), 'utf8');
export const START = 1_797_000_000_000;

/** loadtest/ 아래 모듈의 공개 이름. 없으면 '함수가 없다'로 실패한다 */
export async function need(file, ...names) {
  let m;
  try {
    m = await import(new URL(`../../../${file}`, import.meta.url));
  } catch (e) {
    assert.fail(`loadtest/${file}을 읽지 못했다: ${e?.message ?? e}`);
  }
  for (const n of names) assert.ok(m[n] !== undefined, `loadtest/${file}에 ${n}이 없다`);
  return m;
}

/** 잠든 것이 모두 멈춰 있을 때 가장 이른 것부터 깨우는 시계. 여럿이 함께 자도 벽시계처럼 흐른다 */
export function virtualClock(startMs = START) {
  let now = startMs;
  let order = 0;
  const waiting = [];
  let running = false;
  const pump = () => {
    if (running) return;
    running = true;
    const step = () => {
      waiting.sort((a, b) => a.at - b.at || a.order - b.order);
      const next = waiting.shift();
      if (!next) return void (running = false);
      now = Math.max(now, next.at);
      next.wake();
      setImmediate(() => setImmediate(step));
    };
    setImmediate(() => setImmediate(step));
  };
  return {
    now: () => now,
    sleep: (ms) =>
      new Promise((wake) => {
        waiting.push({ at: now + Math.max(0, ms), order: order++, wake });
        pump();
      }),
  };
}

export const OLD = 'purchase-svc-outbox-relay-7c7c59d5cf-ptbkb';
export const NEW = 'purchase-svc-outbox-relay-7c7c59d5cf-l7j5r';
const KAFKA = 'peaket-dual-0';

/**
 * kind 무대 흉내. o로 어긋나게 한다:
 * - signalWorks(false면 신호 명령은 성공하지만 프로세스는 그대로다), takeoverMs(멈춘 뒤 리더가 바뀌기까지, null이면 안 바뀐다), restartOnStop, pid(프로세스 번호로 나올 글),
 *   fail(이름 → 던질 오류), cut(끊은 연결 수), reconnectMs(null이면 다시 안 붙는다), toxicWorks·toxicStays
 */
export function world(o = {}) {
  const clock = o.clock ?? virtualClock();
  const pids = { [OLD]: ['110812'], [NEW]: ['110990'], [KAFKA]: ['4465', '4502'] };
  const state = Object.fromEntries(Object.values(pids).flat().map((p) => [p, 'S']));
  const restarts = { [OLD]: 0, [NEW]: 0, [KAFKA]: 1 };
  const w = { clock, state, calls: [], stoppedAt: {}, stoppedFor: {}, holder: OLD, cutAt: null, toxics: new Map(), published: { [OLD]: 5_000, [NEW]: 0 }, probes: 0 };
  const call = (name, ...args) => {
    w.calls.push([name, ...args]);
    const err = o.fail?.[name];
    if (typeof err === 'function') {
      const e = err(...args);
      if (e) throw e;
    } else if (err) throw err;
  };
  const podOf = (pid) => Object.keys(pids).find((p) => pids[p].includes(String(pid)));
  w.deps = {
    now: clock.now,
    sleep: clock.sleep,
    target: async (kind) => (call('target', kind), kind === 'kafka-stop' ? { pod: KAFKA, containerId: 'c-kafka' } : { pod: w.holder, containerId: `c-${w.holder}` }),
    pidOf: async (containerId) => (call('pidOf', containerId), o.pid ?? pids[containerId.slice(2) === 'kafka' ? KAFKA : containerId.slice(2)][0]),
    pidsOf: async (pid) => (call('pidsOf', pid), o.pids ?? pids[podOf(pid)]),
    signal: async (list, sig) => {
      call('signal', [...list], sig);
      for (const p of list) {
        if (o.signalWorks === false) continue;
        if (sig === 'STOP') {
          state[p] = o.only && !o.only.includes(String(p)) ? 'S' : 'T';
          w.stoppedAt[podOf(p)] ??= clock.now();
        } else if (state[p] === 'T') state[p] = 'S';
      }
      const pod = podOf(list[0]);
      if (sig === 'CONT' && pod && w.stoppedAt[pod] !== undefined) w.stoppedFor[pod] ??= clock.now() - w.stoppedAt[pod];
      if (sig === 'STOP' && o.restartOnStop && pod) restarts[pod] += 1;
    },
    states: async (list) => (call('states'), list.map((p) => state[p] ?? 'X')),
    restarts: async (pod) => (call('restarts', pod), restarts[pod]),
    leaseHolder: async () => {
      call('leaseHolder');
      const at = w.stoppedAt[OLD];
      const takeoverMs = o.takeoverMs === undefined ? 12_000 : o.takeoverMs;
      if (at !== undefined && takeoverMs !== null && clock.now() - at >= takeoverMs) w.holder = NEW;
      return w.holder;
    },
    published: async (pod) => (call('published', pod), w.published[pod] ?? null),
    kafkaConnects: async () => (call('kafkaConnects'), o.kafkaBack !== false && pids[KAFKA].every((p) => state[p] !== 'T')),
    kafkaPartitions: async () => (call('kafkaPartitions'), w.stoppedFor[KAFKA] !== undefined ? (o.partitionsAfter ?? 6) : 6),
    cutConnections: async () => {
      call('cutConnections');
      w.cutAt = clock.now();
      return o.cut ?? 3;
    },
    newConnections: async () => {
      call('newConnections');
      const ms = o.reconnectMs === undefined ? 1_500 : o.reconnectMs;
      return w.cutAt !== null && ms !== null && clock.now() - w.cutAt >= ms ? 3 : 0;
    },
    toxic: {
      add: async (name, t) => (call('toxic.add', name), void w.toxics.set(name, structuredClone(t))),
      read: async (name) => (call('toxic.read', name), w.toxics.get(name) ?? null),
      remove: async (name) => {
        call('toxic.remove', name);
        if (!o.toxicStays) w.toxics.delete(name);
      },
      probe: async () => {
        call('toxic.probe');
        w.probes += 1;
        const t = o.toxicWorks === false ? undefined : [...w.toxics.values()][0];
        const base = o.baseMs ?? 8;
        if (!t) return { ok: true, ms: base, error: null };
        if (t.type === 'latency') return { ok: true, ms: base + t.attributes.latency, error: null };
        return { ok: false, ms: 5, error: t.type === 'timeout' ? 'timeout' : 'ECONNRESET' };
      },
    },
  };
  w.signals = () => w.calls.filter((c) => c[0] === 'signal').map(([, list, sig]) => `${sig} ${list.join(',')}`);
  return w;
}

/** 초당 12,600행 30분 계획의 장애 셋(V-T28 ①②③) */
export const PLAN = [
  { kind: 'leader-stop', atSecond: 600, durationSeconds: 0 },
  { kind: 'kafka-stop', atSecond: 1_200, durationSeconds: 30 },
  { kind: 'db-cut', atSecond: 1_500, durationSeconds: 0 },
];
/** P-T1의 Toxiproxy 셋(계획 §2 T4: 20·45·70초) */
export const TOXIC_PLAN = [
  { kind: 'toxic-latency', atSecond: 20, durationSeconds: 10, toxic: { type: 'latency', attributes: { latency: 700, jitter: 0 } } },
  { kind: 'toxic-timeout', atSecond: 45, durationSeconds: 10, toxic: { type: 'timeout', attributes: { timeout: 400 } } },
  { kind: 'toxic-reset', atSecond: 70, durationSeconds: 10, toxic: { type: 'reset_peer', attributes: { timeout: 0 } } },
];

/** 주입기 없이 손으로 적은, 정말 걸린 기록 셋. 판정 시험은 여기서 하나씩만 망가뜨린다 */
export function provenRecords() {
  const at = (s) => new Date(START + s * 1_000).toISOString();
  const base = (p, seconds, proof) => ({ ...p, startedAt: at(p.atSecond), endedAt: at(p.atSecond + seconds), applied: true, evidence: `${p.kind} 확인`, proof });
  return [
    base(PLAN[0], 17, { pod: OLD, pids: ['110812'], statesStopped: ['T'], statesResumed: ['S'], holderBefore: OLD, holderAfter: NEW, leaderChangeMs: 12_000, stoppedMs: 17_000, restartsBefore: 0, restartsAfter: 0, publishedAtResume: 5_000 }),
    base(PLAN[1], 30, { pod: KAFKA, pids: ['4465', '4502'], statesStopped: ['T', 'T'], statesResumed: ['S', 'S'], stoppedMs: 30_000, reconnected: true, restartsBefore: 1, restartsAfter: 1, partitionsBefore: 6, partitionsAfter: 6 }),
    base(PLAN[2], 2, { cutConnections: 3, reconnectMs: 1_500 }),
  ];
}
/** 정말 걸리고 풀린 Toxiproxy 기록 셋 */
export function provenToxics() {
  const at = (s) => new Date(START + s * 1_000).toISOString();
  const during = [{ ok: true, ms: 708, error: null }, { ok: false, ms: 400, error: 'timeout' }, { ok: false, ms: 5, error: 'ECONNRESET' }];
  return TOXIC_PLAN.map((p, i) => ({ kind: p.kind, atSecond: p.atSecond, durationSeconds: p.durationSeconds, startedAt: at(p.atSecond), endedAt: at(p.atSecond + 10), applied: true, evidence: `${p.kind} 확인`, proof: { read: p.toxic, before: { ok: true, ms: 8, error: null }, during: during[i], after: { ok: true, ms: 8, error: null } } }));
}
export const withProof = (records, kind, proof) => records.map((r) => (r.kind === kind ? { ...r, proof: { ...r.proof, ...proof } } : r));
