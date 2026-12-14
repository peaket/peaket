// F-08-9-tools-2026-12-14(HOT-480, V-T27·V-T28·P-T1) 장애 주입 도구 시험: 걸리지 않은 장애를 걸렸다고 하지 않고, 유실·부하 부족을 가리지 않는지 본다.
// 1차 측정은 신호가 닿지 않은 Kafka 정지를 applied: true로 적었고, 2차는 첫 주입의 예외로 나머지 둘을 시도조차 안 했다.
// 정본: docs/verification.md §2.5 '구성'(주입은 결과로 확인한다)·V-T27·V-T28, docs/features/payment.md P-T1. 계획: docs/review/plans/F-08-9-tools-2026-12-14.md §2·§4·§5.1.
// 무대는 fixtures/f089/world.mjs가 흉내 낸다. 실제 구성 요소로 보는 것은 f089-toxiproxy.test.mjs와 tools/local/e2e/relay-takeover.e2e.mjs다.
// 실행(저장소 뿌리): node --test loadtest/test/f089-tools.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NEW, need, OLD, PLAN, provenRecords, provenToxics, ROOT, START, text, TOXIC_PLAN, virtualClock, withProof, world } from './fixtures/f089/world.mjs';

const injector = () => need('runner/fault-injector.mjs', 'injectFault', 'scheduleFaults', 'judgeInjection', 'faultPreflight');
const [LEADER, KAFKA, DB] = PLAN;

// ─────────── 주입 하나 ───────────

test('F089T-1 정말 걸린 주입은 증거와 함께 걸렸다고 적는다', async () => {
  const { injectFault, judgeInjection } = await injector();
  const records = [];
  for (const fault of PLAN) {
    const w = world();
    const r = await injectFault(fault, w.deps);
    assert.equal(r.applied, true, `${fault.kind}: ${r.evidence}`);
    assert.deepEqual([r.kind, r.atSecond, r.durationSeconds], [fault.kind, fault.atSecond, fault.durationSeconds], '계획 값을 그대로 적는다');
    assert.ok(Number.isFinite(Date.parse(r.startedAt)) && Number.isFinite(Date.parse(r.endedAt)));
    assert.ok(Object.values(w.state).every((s) => s !== 'T'), `${fault.kind}: 멈춘 채 남았다`);
    records.push({ r, w });
  }
  const [leader, kafka, db] = records;
  // 리더: 새 리더가 선 뒤 5초까지 멈춘다. 깨운 때까지 보낸 수를 남겨야 '깨어난 뒤 보낸 수'를 셀 수 있다
  assert.deepEqual([leader.r.proof.pod, leader.r.proof.holderAfter, leader.r.proof.statesStopped, leader.r.proof.statesResumed, leader.r.proof.publishedAtResume], [OLD, NEW, ['T'], ['S'], 5_000]);
  assert.ok(leader.r.proof.leaderChangeMs >= 12_000 && leader.r.proof.leaderChangeMs < 14_000, `${leader.r.proof.leaderChangeMs}`);
  assert.ok(leader.w.stoppedFor[OLD] >= 17_000 && leader.w.stoppedFor[OLD] <= 20_000, `멈춘 시간 ${leader.w.stoppedFor[OLD]}`);
  // Kafka는 셸 아래 Java가 따로 있다. 하나만 멈추면 브로커는 계속 돈다
  assert.deepEqual(kafka.w.signals(), ['STOP 4465,4502', 'CONT 4465,4502']);
  assert.equal(kafka.w.stoppedFor['peaket-dual-0'], 30_000);
  assert.ok(Math.abs(kafka.r.proof.stoppedMs - 30_000) <= 1_000);
  assert.deepEqual([db.r.proof.cutConnections, db.r.proof.reconnectMs >= 1_500 && db.r.proof.reconnectMs <= 10_000], [3, true]);
  assert.deepEqual(judgeInjection(records.map((x) => x.r), PLAN), { ok: true, problems: [] }, '주입기가 적은 기록을 판정이 받는다');
});

test('F089T-1 ① V-T28 명령이 성공해도 상태가 T가 아니면 걸리지 않은 것이다', async () => {
  const { injectFault } = await injector();
  const cases = {
    '신호가 닿지 않음': [LEADER, { signalWorks: false }],
    'Kafka에 신호가 닿지 않음': [KAFKA, { signalWorks: false }],
    'Kafka 프로세스 둘 가운데 하나만 멈춤': [KAFKA, { only: ['4465'] }],
    // 신호는 닿지 않았는데 마침 리더가 바뀌었다. 바뀐 것만 보면 걸렸다고 적는다
    '리더만 우연히 바뀜': [LEADER, { signalWorks: false, pretend: true }],
    '리더가 안 바뀜': [LEADER, { takeoverMs: null }],
    '멈춘 동안 컨테이너가 다시 뜸': [KAFKA, { restartOnStop: true }],
    '리더 컨테이너가 다시 뜸': [LEADER, { restartOnStop: true }],
    'Kafka에 다시 연결되지 않음': [KAFKA, { kafkaBack: false }],
    '토픽 파티션이 사라짐': [KAFKA, { partitionsAfter: 0 }],
    '끊은 연결이 없음': [DB, { cut: 0 }],
    '다시 붙지 않음': [DB, { reconnectMs: null }],
    '10초를 넘겨 다시 붙음': [DB, { reconnectMs: 12_000 }],
  };
  for (const [name, [fault, o]] of Object.entries(cases)) {
    const w = world(o);
    if (o.pretend) w.deps.leaseHolder = async () => (w.calls.some((c) => c[0] === 'signal') ? NEW : OLD);
    const r = await injectFault(fault, w.deps);
    assert.equal(r.applied, false, `${name}: 걸렸다고 적었다`);
    assert.ok(typeof r.evidence === 'string' && r.evidence.length > 0, `${name}: 까닭이 없다`);
    assert.deepEqual([r.kind, r.atSecond], [fault.kind, fault.atSecond], name);
    assert.ok(Object.values(w.state).every((s) => s !== 'T'), `${name}: 멈춘 채 남았다`);
  }
});

test('F089T-1 ③ 확인 도중 실패해도 멈춘 프로세스를 깨운다', async () => {
  const { injectFault } = await injector();
  const boom = () => new Error('확인 실패');
  // 리더가 끝내 안 바뀌면 40초에 깨운다(생존 검사 한도 약 1분보다 짧다)
  const stuck = world({ takeoverMs: null });
  assert.equal((await injectFault(LEADER, stuck.deps)).applied, false);
  assert.ok(stuck.stoppedFor[OLD] >= 38_000 && stuck.stoppedFor[OLD] <= 41_000, `멈춘 시간 ${stuck.stoppedFor[OLD]}`);
  let calls = 0;
  for (const [name, fault, fail] of [
    ['상태를 못 읽음', LEADER, { states: boom }],
    ['Lease를 못 읽음', LEADER, { leaseHolder: () => ((calls += 1) > 2 ? boom() : null) }],
    ['Kafka 상태를 못 읽음', KAFKA, { states: boom }],
    // 깨우는 명령이 한 번 실패했다고 멈춘 채 두지 않는다
    ['깨우기가 한 번 실패', KAFKA, { signal: ((n) => (_l, sig) => (sig === 'CONT' && (n += 1) === 1 ? boom() : null))(0) }],
  ]) {
    calls = 0;
    const w = world({ fail });
    const r = await injectFault(fault, w.deps);
    assert.ok(w.signals().some((s) => s.startsWith('STOP')), `${name}: 멈춘 적이 없다`);
    assert.ok(Object.values(w.state).every((s) => s !== 'T'), `${name}: 멈춘 채 끝났다`);
    if (name !== '깨우기가 한 번 실패') assert.equal(r.applied, false, name);
  }
});

test('F089T-1 ④ 프로세스 번호가 0·빈 글·글자면 신호를 보내지 않는다', async () => {
  const { injectFault } = await injector();
  // 1차의 실제 실패 모양: 번호가 빈 값이었다. 0은 '프로세스가 없다'이고 kill 0은 엉뚱한 프로세스 묶음에 간다
  for (const pid of ['', '0', 'null', '<no value>', '-1', '12 34', '007', '4465; rm']) {
    for (const fault of [LEADER, KAFKA]) {
      const w = world({ pid });
      const r = await injectFault(fault, w.deps);
      assert.deepEqual([r.applied, w.signals()], [false, []], `${fault.kind} '${pid}'`);
    }
  }
  // 함께 멈출 프로세스 목록에 하나라도 이상하거나 목록이 비었으면 보내지 않는다
  for (const pids of [['4465', '0'], ['4465', ''], []]) {
    const w = world({ pids });
    assert.deepEqual([(await injectFault(KAFKA, w.deps)).applied, w.signals()], [false, []], JSON.stringify(pids));
  }
});

// ─────────── 차례와 때 ───────────

/** 부른 때(부하 시작부터 초)를 종류별로 적는 무대. 주입마다 다른 무대라 앞 주입의 상태가 뒤에 섞이지 않는다 */
function timeline(o = {}) {
  const w = world(o);
  const firstAt = {};
  for (const [name, kind] of [['target', null], ['cutConnections', 'db-cut']]) {
    const real = w.deps[name];
    w.deps[name] = async (...args) => {
      firstAt[kind ?? args[0]] ??= (w.clock.now() - START) / 1_000;
      return real(...args);
    };
  }
  return { w, firstAt };
}

test('F089T-1 ② 첫 주입이 던져도 나머지 둘을 제때 한다', async () => {
  const { scheduleFaults } = await injector();
  // 2차 실행에서 주입기를 죽인 실제 오류 글
  const real = new Error(text('docs', 'perf-ledger', 'runs', '2026-11-28-relay-fault-f089', 'faults-error.txt').slice(0, 900));
  assert.match(real.message, /executable file not found/);
  const { w, firstAt } = timeline({ fail: { signal: (list) => (list[0] === '110812' ? real : null) } });
  const records = await scheduleFaults(PLAN, START, w.deps);
  assert.deepEqual(records.map((r) => [r.kind, r.applied]), [['leader-stop', false], ['kafka-stop', true], ['db-cut', true]]);
  assert.match(records[0].evidence, /executable file not found/, '까닭을 남기지 않았다');
  assert.ok(Math.abs(firstAt['kafka-stop'] - 1_200) <= 1 && Math.abs(firstAt['db-cut'] - 1_500) <= 1, JSON.stringify(firstAt));
});

test('F089T-2 ① 주입 시각은 시작 시각에서 세고 로그를 읽지 않는다', async () => {
  const { scheduleFaults } = await injector();
  // 부하가 시작하고 7초 뒤에 예약했다. 예약한 때부터 세면 모두 7초 늦는다
  const clock = virtualClock(START + 7_000);
  const { w, firstAt } = timeline({ clock });
  const records = await scheduleFaults(PLAN, START, w.deps);
  for (const { kind, atSecond } of PLAN) assert.ok(Math.abs(firstAt[kind] - atSecond) <= 1, `${kind} ${firstAt[kind]}초`);
  assert.deepEqual(records.map((r) => r.applied), [true, true, true]);
  for (const r of records) assert.ok(Math.abs(Date.parse(r.startedAt) - START - r.atSecond * 1_000) <= 1_000, `${r.kind}의 startedAt`);
  // 앞 주입이 길어져도 뒤 주입은 제때다(차례로 기다리지 않는다)
  const tight = [{ ...LEADER, atSecond: 10 }, { ...KAFKA, atSecond: 30 }, { ...DB, atSecond: 31 }];
  const t = timeline();
  await scheduleFaults(tight, START, t.w.deps);
  for (const { kind, atSecond } of tight) assert.ok(Math.abs(t.firstAt[kind] - atSecond) <= 1, `${kind} ${t.firstAt[kind]}초`);
  assert.doesNotMatch(text('loadtest', 'runner', 'fault-injector.mjs'), /k6\.log|\.log['"`]/, '주입기가 로그 파일을 읽는다');
});

// ─────────── 기록의 판정 ───────────

test('F089T-1 ⑤ 1차·2차의 실제 기록은 모두 거부한다', async () => {
  const { judgeInjection } = await injector();
  const good = provenRecords();
  assert.deepEqual(judgeInjection(good, PLAN), { ok: true, problems: [] });
  // 2차: 장부에 남은 기록 그대로
  const second = text('docs', 'perf-ledger', 'runs', '2026-11-28-relay-fault-f089', 'faults.ndjson').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(second.length, 3);
  assert.equal(judgeInjection(second, PLAN).ok, false);
  // 1차(docs/review/measurements/F-08-9.md §3의 표): 신호가 닿지 않은 Kafka 정지 두 줄이 applied: true였다. 다른 둘은 멀쩡해도 거부한다
  for (const evidence of ['PID 없음', 'PID 4465, kill: No such process']) {
    const { proof: _none, ...kafka } = good[1];
    const r = judgeInjection([good[0], { ...kafka, evidence }, good[2]], PLAN);
    assert.equal(r.ok, false, evidence);
    assert.ok(r.problems.some((p) => p.includes('kafka-stop')), JSON.stringify(r.problems));
  }
  // 1차에서 리더 정지만 걸렸고 DB 끊기는 개수만 적었다
  assert.equal(judgeInjection([good[0], good[1], { ...good[2], proof: undefined, evidence: 'terminated=3' }], PLAN).ok, false);
});

test('F089T-1 ⑤ applied가 참이어도 증거가 조건과 다르면 거부한다', async () => {
  const { judgeInjection } = await injector();
  const bad = [
    ['leader-stop', { statesStopped: ['S'] }],
    ['leader-stop', { statesStopped: [] }],
    ['leader-stop', { statesResumed: ['T'] }],
    ['leader-stop', { holderAfter: OLD }],
    ['leader-stop', { leaderChangeMs: null }],
    ['leader-stop', { restartsAfter: 1 }],
    ['kafka-stop', { statesStopped: ['T', 'S'] }],
    ['kafka-stop', { statesResumed: ['S', 'T'] }],
    ['kafka-stop', { reconnected: false }],
    ['kafka-stop', { restartsAfter: 2 }],
    ['kafka-stop', { partitionsAfter: 0 }],
    ['kafka-stop', { stoppedMs: null }],
    ['db-cut', { cutConnections: 0 }],
    ['db-cut', { reconnectMs: null }],
    ['db-cut', { reconnectMs: 10_001 }],
  ];
  for (const [kind, proof] of bad) {
    const r = judgeInjection(withProof(provenRecords(), kind, proof), PLAN);
    assert.equal(r.ok, false, `${kind} ${JSON.stringify(proof)}`);
    assert.ok(r.problems.some((p) => p.includes(kind)), JSON.stringify(r.problems));
  }
  assert.equal(judgeInjection(withProof(provenRecords(), 'db-cut', { reconnectMs: 10_000 }), PLAN).ok, true, '딱 10초');
});

test('F089T-1 ⑥ Kafka 정지 시간의 경계', async () => {
  const { judgeInjection } = await injector();
  const judge = (stoppedMs, plan = PLAN) => judgeInjection(withProof(provenRecords(), 'kafka-stop', { stoppedMs }).map((r, i) => ({ ...r, durationSeconds: plan[i].durationSeconds })), plan).ok;
  assert.deepEqual([29_000, 31_000].map((ms) => judge(ms)), [true, true]);
  assert.deepEqual([28_999, 28_900, 31_001, 31_100].map((ms) => judge(ms)), [false, false, false, false]);
  // 길이는 계획 값이다. 3초 정지를 30초와 견주지 않는다(F089T-5 ③)
  const short = PLAN.map((p) => (p.kind === 'kafka-stop' ? { ...p, durationSeconds: 3 } : p));
  assert.deepEqual([judge(3_200, short), judge(30_000, short)], [true, false]);
});

// ─────────── Toxiproxy 주입 ───────────

test('F089T-1 ① P-T1 제어 API가 받아도 확인 요청이 늦거나 실패하지 않으면 걸리지 않은 것이다', async () => {
  const { injectFault, judgeInjection } = await injector();
  const records = [];
  for (const fault of TOXIC_PLAN) {
    const w = world();
    const r = await injectFault(fault, w.deps);
    assert.equal(r.applied, true, `${fault.kind}: ${r.evidence}`);
    assert.equal(w.toxics.size, 0, `${fault.kind}: 장애를 풀지 않았다`);
    records.push(r);
    // 중계기를 지나지 않는 길로 확인했다(제어 API에는 있다)
    const bypass = world({ toxicWorks: false });
    assert.equal((await injectFault(fault, bypass.deps)).applied, false, `${fault.kind}: 확인 요청이 정상인데 걸렸다고 했다`);
    assert.equal(bypass.toxics.size, 0);
    // 걸렸지만 풀리지 않았다: 뒤의 모든 결제가 장애를 맞는다
    assert.equal((await injectFault(fault, world({ toxicStays: true }).deps)).applied, false, `${fault.kind}: 풀리지 않았다`);
    // 제어 API에 그 항목이 없다
    const lost = world();
    lost.deps.toxic.read = async () => null;
    assert.equal((await injectFault(fault, lost.deps)).applied, false, `${fault.kind}: 제어 API에 없다`);
    // 확인 도중 던져도 장애를 걷는다
    const broken = world({ fail: { 'toxic.read': new Error('제어 API 끊김') } });
    assert.equal((await injectFault(fault, broken.deps)).applied, false);
    assert.equal(broken.toxics.size, 0, `${fault.kind}: 확인이 실패하자 장애를 남겼다`);
  }
  assert.deepEqual(judgeInjection(records, TOXIC_PLAN), { ok: true, problems: [] });
  // 원래 700ms 넘게 걸리던 길이면 700ms 지연이 걸렸다는 증거가 아니다
  assert.equal((await injectFault(TOXIC_PLAN[0], world({ toxicWorks: false, baseMs: 900 }).deps)).applied, false);

  const good = provenToxics();
  assert.deepEqual(judgeInjection(good, TOXIC_PLAN), { ok: true, problems: [] });
  const fast = { ok: true, ms: 8, error: null };
  const down = { ok: false, ms: 5, error: 'ECONNREFUSED' };
  for (const [kind, proof] of [['toxic-latency', { during: fast }], ['toxic-latency', { during: { ...fast, ms: 699 } }], ['toxic-timeout', { during: fast }], ['toxic-reset', { during: fast }], ['toxic-reset', { after: down }], ['toxic-timeout', { before: down }], ['toxic-latency', { read: null }]]) {
    assert.equal(judgeInjection(withProof(good, kind, proof), TOXIC_PLAN).ok, false, `${kind} ${JSON.stringify(proof)}`);
  }
});

test('F089T-1 P-T1의 Toxiproxy 셋은 20·45·70초에 한 번씩이다', async () => {
  const { toxicPlan } = await need('runner/fault-injector.mjs', 'toxicPlan');
  const plan = toxicPlan();
  assert.deepEqual(plan.map((p) => [p.kind, p.atSecond, p.toxic.type]), [['toxic-latency', 20, 'latency'], ['toxic-timeout', 45, 'timeout'], ['toxic-reset', 70, 'reset_peer']]);
  for (let i = 1; i < plan.length; i++) assert.ok(plan[i - 1].atSecond + plan[i - 1].durationSeconds < plan[i].atSecond, '앞 장애가 걸린 채 다음 장애를 건다');
  for (const p of plan) assert.ok(p.durationSeconds > 0);
});

// ─────────── 부하 앞의 확인 ───────────

/** 확인 단계가 읽는 것. 하나씩 어긋나게 한다 */
const ready = (o = {}) => ({
  relayPods: async () => [OLD, NEW],
  leaderMetric: async (pod) => (pod === OLD ? 1 : 0),
  nodeReady: async () => true,
  toxicReady: async () => true,
  kafkaToleranceSeconds: async () => 300,
  ...o,
});
const NOT_READY = {
  '리더 0개': { leaderMetric: async () => 0 },
  '리더 2개': { leaderMetric: async () => 1 },
  '릴레이 1개': { relayPods: async () => [OLD] },
  '생존 검사 여유 30초': { kafkaToleranceSeconds: async () => 30 },
  '생존 검사 여유 59초': { kafkaToleranceSeconds: async () => 59 },
  'crictl이 답하지 않음': { nodeReady: async () => Promise.reject(new Error('docker exec 실패')) },
  '리더 지표를 못 읽음': { leaderMetric: async () => null },
};

test('F089T-1 ⑦ 확인 단계가 하나라도 실패하면 준비됐다고 하지 않는다', async () => {
  const { faultPreflight } = await injector();
  assert.deepEqual(await faultPreflight(ready()), { ok: true, problems: [] });
  assert.equal((await faultPreflight(ready({ kafkaToleranceSeconds: async () => 60 }))).ok, true, '딱 60초');
  for (const [name, o] of Object.entries({ ...NOT_READY, '제어 API 없음': { toxicReady: async () => Promise.reject(new Error('ECONNREFUSED')) } })) {
    const r = await faultPreflight(ready(o));
    assert.equal(r.ok, false, name);
    assert.ok(r.problems.length > 0 && r.problems.every((p) => typeof p === 'string' && p.length > 0), name);
  }
  // Toxiproxy를 쓰지 않는 실행(v1 relay-fault)은 그 확인을 주지 않는다
  assert.equal((await faultPreflight(ready({ toxicReady: undefined }))).ok, true);
});

// ─────────── 고른 부하 ───────────

test('F089T-3 ① 쓰는 식은 N행·키 반복·seq 차례를 지킨다', async () => {
  const { relayRow } = await need('runner/relay-evidence.mjs', 'relayRow');
  const N = 3_000;
  const rows = Array.from({ length: N }, (_, i) => relayRow(i + 1));
  assert.equal(new Set(rows.map((r) => r.id)).size, N, 'ID가 겹친다');
  const byKey = new Map();
  for (const r of rows) byKey.set(r.key, [...(byKey.get(r.key) ?? []), r.seq]);
  assert.ok(byKey.size > 1 && byKey.size < N, `키 ${byKey.size}개`);
  // 같은 키가 여러 번 나와야 순서를 볼 수 있다. 쓴 차례대로 seq가 커진다
  assert.ok(Math.max(...[...byKey.values()].map((s) => s.length)) >= 10);
  for (const [key, seqs] of byKey) for (let i = 1; i < seqs.length; i++) assert.ok(seqs[i] > seqs[i - 1], `${key}의 ${i}번째`);
  assert.deepEqual(relayRow(17), relayRow(17), '같은 n이면 같은 행이다(보낸 목록을 식으로 다시 만든다)');
  for (const bad of [0, -1, 1.5, '3']) assert.throws(() => relayRow(bad), RangeError);
});

test('F089T-3 ② 늦은 묶음이 1%를 넘으면 무효다', async () => {
  const { loadPace } = await need('runner/relay-evidence.mjs', 'loadPace');
  const batches = (late, total, lateMs) => Array.from({ length: total }, (_, i) => ({ plannedMs: START + i * 100, committedMs: START + i * 100 + (i < late ? lateMs : 20) }));
  assert.deepEqual(loadPace(batches(2, 200, 1_001)), { ok: true, total: 200, late: 2 }, '정확히 1%');
  assert.deepEqual(loadPace(batches(3, 200, 1_001)), { ok: false, total: 200, late: 3 });
  assert.deepEqual(loadPace(batches(200, 200, 1_000)), { ok: true, total: 200, late: 0 }, '딱 1초는 늦은 것이 아니다');
  assert.equal(loadPace([]).ok, false, '묶음 기록이 없으면 고르다고 하지 않는다');
});

// ─────────── 판정 ───────────

/** 조건을 모두 지킨 V-T27·V-T28 실행의 집계 */
const cleanRun = () => ({
  runId: 'run-7', mainSeconds: 1_800, rate: 12_600, sentRows: 22_680_000, outboxRows: 22_680_000, receivedRows: 22_680_004, remainingRows: 0,
  missingRows: 0, orderViolations: 0, eventKeyMismatches: 0, duplicates: 4, duplicatesAfter: 1, keyPartitions: 0, oldLeaderSends: 0, maxKeyRepeats: 1_260,
  payment: { runId: 'run-7', mode: 'load', rate: 20, p99Ms: 1_900, p99BrokerRestartMs: 2_400, brokerSamples: 2_300, pullCount: 3, generatorValid: true },
  lagSeconds: [0.02, 0.05], batchSeconds: [0.004, 0.009], batches: { ok: true, total: 18_000, late: 12 }, unplannedRestarts: [],
  faults: provenRecords(), leaderChangeMs: 12_000, relayCpuPctPoints: 2.5, baseline: { runId: 'base-7', rate: 12_600 },
});

test('F089T-4 ① 무효 조건마다 하나만 어긴 실행이 무효다', async () => {
  const { judgeRelayRun } = await need('runner/relay-fault.mjs', 'judgeRelayRun');
  const clean = judgeRelayRun(cleanRun());
  assert.deepEqual([clean.verdict, clean.problems], ['pass', []]);
  const pay = (o) => ({ payment: { ...cleanRun().payment, ...o } });
  const bad = {
    '주입 하나가 안 걸림': { faults: provenRecords().map((r) => (r.kind === 'db-cut' ? { ...r, applied: false } : r)) },
    '증거 없는 applied': { faults: provenRecords().map(({ proof: _p, ...r }) => r) },
    'Kafka 정지가 31초 넘음': { faults: withProof(provenRecords(), 'kafka-stop', { stoppedMs: 31_500 }) },
    '리더 변경 시간 없음': { leaderChangeMs: null },
    '옛 리더 지표를 못 읽음': { oldLeaderSends: null },
    'Outbox 행 수가 계획과 다름': { outboxRows: 22_679_999 },
    '남은 행이 있음': { remainingRows: 1 },
    '남은 행을 못 읽음': { remainingRows: null },
    '한 키가 두 파티션에 있음': { keyPartitions: 1 },
    '늦은 묶음이 1% 넘음': { batches: { ok: false, total: 18_000, late: 181 } },
    '묶음 기록이 없음': { batches: undefined },
    '소비자가 계획 밖으로 재시작': { unplannedRestarts: ['f089-consumer'] },
    '재시작을 확인하지 못함': { unplannedRestarts: undefined },
    '결제 발생기 무효': pay({ generatorValid: false }),
    '브로커 구간 표본 99건': pay({ brokerSamples: 99 }),
    '브로커 구간 표본을 안 셈': pay({ brokerSamples: undefined }),
  };
  for (const [name, o] of Object.entries(bad)) {
    const r = judgeRelayRun({ ...cleanRun(), ...o });
    assert.equal(r.verdict, 'invalid', name);
    assert.ok(r.problems.length > 0, `${name}: 까닭이 없다`);
  }
  assert.equal(judgeRelayRun({ ...cleanRun(), ...pay({ brokerSamples: 100 }) }).verdict, 'pass', '딱 100건');
  // 기준 실행이 없거나 다른 부하면 DB CPU 증가분은 통과가 아니다
  for (const baseline of [null, { runId: 'base-7', rate: 1_260 }]) assert.notEqual(judgeRelayRun({ ...cleanRun(), baseline }).verdict, 'pass', JSON.stringify(baseline));
  // 다시 온 사건이 없으면 eventKey는 볼 것이 없었다. 0을 통과로 적지 않는다
  assert.equal(judgeRelayRun({ ...cleanRun(), duplicates: 0, duplicatesAfter: 0 }).summary.eventKey, '미측정');
  assert.equal(clean.summary.eventKey, 0);
});

test('F089T-4 ① 유실·뒤집힘 1건은 주입 실패와 겹쳐도 무효가 아니라 실패다', async () => {
  const { judgeRelayRun } = await need('runner/relay-fault.mjs', 'judgeRelayRun');
  const noFault = { faults: provenRecords().map((r) => ({ ...r, applied: false })) };
  for (const lost of [{ missingRows: 1 }, { orderViolations: 1 }, { eventKeyMismatches: 1 }, { oldLeaderSends: 1 }]) {
    for (const also of [{}, noFault, { remainingRows: 5 }, { batches: { ok: false, total: 100, late: 2 } }]) {
      const r = judgeRelayRun({ ...cleanRun(), ...also, ...lost });
      assert.equal(r.verdict, 'fail', `${JSON.stringify(lost)} + ${Object.keys(also)}`);
    }
  }
  // 실패로 적되 무효 사유도 지우지 않는다
  assert.ok(judgeRelayRun({ ...cleanRun(), ...noFault, missingRows: 1 }).problems.length >= 2);
});

test('F089T-4 ① P-T1은 Toxiproxy 셋이 모두 걸린 실행만 유효하다', async () => {
  const { judgePaymentFaultRun } = await need('runner/relay-fault.mjs', 'judgePaymentFaultRun');
  const clean = {
    generator: { valid: true, dropped: 0 },
    simNdjson: JSON.stringify({ kind: 'pg_charge', payment_ref: 'p1', status: 'DONE' }),
    payment: [{ payment_ref: 'p1' }],
    webhook: { sent: 2, processed: 1 },
    invariants: { P1: 'PASS', P6: 'PASS', S3: 'SKIPPED' },
    toxics: provenToxics(),
  };
  assert.equal(judgePaymentFaultRun(clean).verdict, 'pass');
  const off = (kind) => provenToxics().map((r) => (r.kind === kind ? { ...r, applied: false } : r));
  for (const [name, toxics] of [['없음', undefined], ['빈 목록', []], ['둘뿐', provenToxics().slice(0, 2)], ...TOXIC_PLAN.map((p) => [p.kind, off(p.kind)]), ['증거 없음', provenToxics().map(({ proof: _p, ...r }) => r)]]) {
    assert.equal(judgePaymentFaultRun({ ...clean, toxics }).verdict, 'invalid', name);
  }
  // 원장이 어긋났으면 장애가 안 걸렸어도 실패다
  assert.equal(judgePaymentFaultRun({ ...clean, toxics: [], payment: [] }).verdict, 'fail');
});

// ─────────── 실행 경로 ───────────

const relayArgs = async (...argv) => (await need('runner/relay-fault.mjs', 'parseRelayFaultArgs')).parseRelayFaultArgs(argv);

test('F089T-4 ② 20/s·30분은 받고 300/s·30분은 되는 값을 말하며 거절한다', async () => {
  const { relayRunPlan } = await need('runner/relay-run.mjs', 'relayRunPlan');
  const plan = relayRunPlan(await relayArgs('--main', '1800', '--rate', '12600', '--payment-rate', '20'));
  // (10 + 1,800)초 × 20/s + 2 = 36,202명, 한 사람 두 좌석
  assert.deepEqual([plan.payment.users, plan.payment.seats, plan.payment.rate], [36_202, 72_404, 20]);
  assert.deepEqual(plan.faults, PLAN);
  assert.equal(plan.load.batchRows, 1_260);
  const at = async (rate) => relayRunPlan(await relayArgs('--main', '1800', '--rate', '12600', '--payment-rate', String(rate)));
  // 되는 값: (50,000 − 2) ÷ 1,810 = 27.6 → 27
  assert.equal((await at(27)).payment.users, 48_872);
  await assert.rejects(at(28), (e) => e?.name === 'UsageError');
  await assert.rejects(at(300), (e) => e?.name === 'UsageError' && /\b27\b/.test(e.message));
});

test('F089T-4 ③ 리허설은 주입 셋 사이가 30초 넘게 벌어지고, 모두 걸려도 판정이 무효이며, --record와 함께 거절한다', async () => {
  const { relayRunPlan } = await need('runner/relay-run.mjs', 'relayRunPlan');
  const { judgeRelayRun } = await need('runner/relay-fault.mjs', 'judgeRelayRun');
  const a = await relayArgs('--rehearse', '--rate', '1260', '--payment-rate', '20');
  assert.deepEqual([a.rehearse, a.mainSeconds], [true, 240]);
  const { faults } = relayRunPlan(a);
  assert.deepEqual(faults.map((f) => [f.kind, f.atSecond, f.durationSeconds]), [['leader-stop', 60, 0], ['kafka-stop', 120, 30], ['db-cut', 200, 0]]);
  for (let i = 1; i < faults.length; i++) assert.ok(faults[i].atSecond - faults[i - 1].atSecond - faults[i - 1].durationSeconds > 30);
  const at = Object.fromEntries(faults.map((f) => [f.kind, f.atSecond]));
  const all = { ...cleanRun(), rehearse: true, mainSeconds: 240, rate: 1_260, faults: provenRecords().map((r) => ({ ...r, atSecond: at[r.kind] })) };
  const r = judgeRelayRun(all);
  assert.equal(r.verdict, 'invalid');
  assert.ok(r.problems.some((p) => p.includes('리허설')), JSON.stringify(r.problems));
  // 본 실행의 모양을 그대로 줘도 리허설이면 통과가 아니다
  assert.equal(judgeRelayRun({ ...cleanRun(), rehearse: true }).verdict, 'invalid');
  for (const extra of [['--record', '--run-id', '2026-12-15-rehearsal-f089'], ['--main', '1800']]) await assert.rejects(relayArgs('--rehearse', '--rate', '1260', ...extra), (e) => e?.name === 'UsageError', extra.join(' '));
  assert.ok(!(await relayArgs('--main', '1800')).rehearse);
});

/** 실행기가 밖에서 받는 무대. 부하·소비자·결제·세기를 흉내 내고 부른 차례를 적는다 */
function stage(o = {}) {
  const w = world(o.world);
  const files = {};
  const log = [];
  const deps = {
    ...w.deps,
    ...ready(o.ready),
    prepare: async () => void log.push('prepare'),
    startConsumer: async () => void log.push('consumer'),
    startPayment: async (p) => {
      log.push('payment');
      // 1,200초의 브로커 정지부터 2분 안에 시작한 확정은 느리다
      const brokerAt = w.clock.now() + 1_200_000;
      const steps = Array.from({ length: p.rate * 1_800 }, (_, i) => ({ kind: 'pay_step', step: 'confirm', phase: 'main', startedMs: brokerAt - 1_200_000 + i * (1_000 / p.rate), status: 200, type: 'none', ms: 900 }));
      for (const s of steps) if (s.startedMs >= brokerAt && s.startedMs < brokerAt + 120_000) s.ms = o.brokerMs ?? 2_500;
      if (o.fewBroker) steps.splice(0, steps.length, ...steps.filter((s) => s.ms === 900));
      return { done: (async () => ({ runId: 'r-9', steps, generatorValid: o.generatorValid ?? true, pullCount: 2 }))() };
    },
    startWriter: async (load) => {
      log.push('writer');
      const startMs = w.clock.now();
      const total = Math.ceil(load.rows / load.batchRows);
      return { startMs, done: (async () => (await w.clock.sleep(1_800_000), { rows: load.rows - (o.unwritten ?? 0), batches: Array.from({ length: total }, (_, i) => ({ plannedMs: startMs + i * 100, committedMs: startMs + i * 100 + (i < (o.lateBatches ?? 0) ? 5_000 : 30) })) }))() };
    },
    remaining: async () => o.remaining ?? 0,
    count: async (name) => ({ missing: 0, order: 0, eventKey: 0, duplicates: 4, duplicatesAfter: 1, keyPartitions: 0, hotKeys: 1_260, received: 22_680_004, ...o.counts })[name],
    samples: async () => ({ lagSeconds: [0.02], batchSeconds: [0.004], relayCpuPctPoints: 1, baseline: { runId: 'b', rate: 12_600 } }),
    unplannedRestarts: async () => o.restarts ?? [],
    restore: async () => void log.push('restore'),
    write: async (file, value) => void (files[file] = value),
  };
  const real = deps.published;
  deps.published = async (pod) => (log.includes('writer') && w.stoppedFor[OLD] !== undefined && pod === OLD && o.oldLeaderSends ? ((w.published[OLD] += o.oldLeaderSends), real(pod)) : real(pod));
  return { deps, files, log, w };
}
async function runRelay(o = {}) {
  const { runRelayFault } = await need('runner/relay-run.mjs', 'runRelayFault');
  const s = stage(o);
  const a = { ...(await relayArgs('--main', '1800', '--rate', '12600', '--payment-rate', '20')), runId: 'r-9' };
  try {
    s.result = await runRelayFault(a, s.deps);
    s.run = s.files['relay-run.json'];
  } catch (e) {
    s.error = e;
  }
  return s;
}

test('F089T-1 ⑦ 확인 단계가 실패한 실행은 쓰기도 결제도 시작하지 않는다', async () => {
  for (const [name, r] of Object.entries(NOT_READY)) {
    const s = await runRelay({ ready: r });
    assert.ok(!s.log.includes('writer') && !s.log.includes('payment'), `${name}: 부하를 걸었다(${s.log})`);
    assert.ok(s.error !== undefined || s.result.exitCode !== 0, `${name}: 성공으로 끝났다`);
    assert.deepEqual(s.w.signals(), [], name);
  }
});

test('F089T-4 ① 실행기는 주입·세기·결제를 이어 판정하고, 걸리지 않은 주입이나 모자란 부하를 통과로 적지 않는다', async () => {
  const good = await runRelay();
  assert.equal(good.error, undefined, String(good.error?.stack));
  assert.deepEqual([good.run.verdict, good.run.problems], ['pass', []]);
  assert.equal(good.result.exitCode, 0);
  // 같은 실행의 결제: 브로커 정지부터 2분을 따로 센다(전체 p99도 느린 2분이 정한다)
  assert.equal(good.run.summary.paymentP99BrokerRestartMs, 2_500);
  assert.equal(good.run.summary.oldLeaderSends, 0);
  assert.equal(good.files['faults.ndjson'].trim().split('\n').length, 3);
  assert.ok(good.log.indexOf('consumer') >= 0 && good.log.indexOf('consumer') < good.log.indexOf('writer'), '받는 쪽이 먼저 떠 있어야 한다');
  assert.equal(good.log.at(-1), 'restore');

  const cases = [
    ['리더에 신호가 닿지 않음', { world: { fail: { signal: (l) => (l[0] === '110812' ? new Error('kill 없음') : null) } } }, 'invalid'],
    ['유실 1건', { counts: { missing: 1 } }, 'fail'],
    ['유실 1건 + 주입 실패', { counts: { missing: 1 }, world: { signalWorks: false } }, 'fail'],
    ['순서 뒤집힘 1건', { counts: { order: 1 } }, 'fail'],
    ['깨어난 옛 리더가 보냄', { oldLeaderSends: 7 }, 'fail'],
    ['Outbox에 다 못 씀', { unwritten: 1_260 }, 'invalid'],
    ['늦은 묶음 1% 초과', { lateBatches: 200 }, 'invalid'],
    ['남은 행이 0이 되지 않음', { remaining: 40 }, 'invalid'],
    ['브로커 구간 결제가 없음', { fewBroker: true }, 'invalid'],
    ['결제 발생기 무효', { generatorValid: false }, 'invalid'],
    ['릴레이가 다시 뜸', { restarts: ['relay'] }, 'invalid'],
    ['한 키가 두 파티션', { counts: { keyPartitions: 2 } }, 'invalid'],
  ];
  for (const [name, o, verdict] of cases) {
    const s = await runRelay(o);
    assert.equal(s.error, undefined, `${name}: ${s.error?.stack}`);
    assert.equal(s.run.verdict, verdict, `${name}: ${JSON.stringify(s.run.problems)}`);
    assert.notEqual(s.result.exitCode, 0, name);
    assert.equal(s.files['faults.ndjson'].trim().split('\n').length, 3, `${name}: 주입 기록이 빠졌다`);
    assert.ok(s.log.includes('restore'), name);
  }
});

test('F089T-4 ① 실행 도중 던져도 멈춘 프로세스를 깨우고 무대를 되돌린다', async () => {
  const { runRelayFault } = await need('runner/relay-run.mjs', 'runRelayFault');
  const s = stage();
  const start = s.deps.startWriter;
  // 리더를 멈춘 뒤(610초) 쓰기가 죽는다
  s.deps.startWriter = async (load) => ({ ...(await start(load)), done: (async () => (await s.w.clock.sleep(605_000), Promise.reject(new Error('쓰기 실패'))))() });
  await assert.rejects(runRelayFault({ ...(await relayArgs('--main', '1800', '--rate', '12600', '--payment-rate', '20')), runId: 'r-9' }, s.deps), /쓰기 실패/);
  assert.ok(Object.values(s.w.state).every((x) => x !== 'T'), '멈춘 채 끝났다');
  assert.ok(s.log.includes('restore'));
});

test('F089T-4 ④ 실행 스위치가 없으면 아무것도 띄우지 않고, 상한을 넘는 결제는 무대를 찾기 전에 거절한다', () => {
  const out = mkdtempSync(join(tmpdir(), 'f089t-'));
  // 잘못 구현돼 무대를 찾더라도 실제 클러스터에 닿지 않게 없는 이름을 준다
  const cli = (execute, dir, ...argv) => spawnSync(process.execPath, ['loadtest/run.mjs', 'v1', ...argv, '--out', join(out, dir)], { cwd: ROOT, encoding: 'utf8', timeout: 60_000, env: { ...process.env, PEAKET_CLUSTER: 'f089t-none', PEAKET_F089_EXECUTE: execute } });
  const relay = (rate) => ['relay-fault', '--main', '1800', '--rate', '12600', '--payment-rate', rate];
  try {
    for (const [execute, dir, argv] of [['', 'a', relay('300')], ['0', 'b', relay('20')], ['', 'c', ['payment-fault', '--payments', '10000', '--rate', '100']]]) {
      const r = cli(execute, dir, ...argv);
      assert.equal(r.status, 0, `${dir}: ${r.stderr}`);
      assert.deepEqual(readdirSync(join(out, dir)), ['command.json']);
      assert.equal(JSON.parse(readFileSync(join(out, dir, 'command.json'), 'utf8')).execute, false);
    }
    const refused = cli('1', 'd', ...relay('300'));
    assert.notEqual(refused.status, 0, '사용자 5만을 넘는 결제를 실행한다고 했다');
    assert.match(refused.stderr, /\b27\b/);
    assert.equal(existsSync(join(out, 'd', 'relay-run.json')), false);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
