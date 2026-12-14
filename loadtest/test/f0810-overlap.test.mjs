// F-08-10-tools-2026-12-14(HOT-500, V-T18) 겹치는 실행기 시험: 결제와 진입을 한 실행으로 겹치고, 겹치지 않았거나 부하가 모자란 실행을 유효라고 하지 않는지 본다.
// 정본: docs/verification.md §3.9 'v1 경로'(겹치는 실행의 회차 둘)·'발생기 지표와 무효 판정'·V-T18. 계획: docs/review/plans/F-08-10-tools-2026-12-14.md §2 T5·§4·§5.
// 무대(잠금·회차·파드·파일·시계)는 stage()가 흉내 낸다. 계산·합치기·판정은 진짜다. Docker·kind·k6를 쓰지 않는다.
// 실행(저장소 뿌리): node --test loadtest/test/f0810-overlap.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { countsOf, fixture, journey, logged, need, POD_C, POD_D, ROOT, STEPS, T0 } from './fixtures/f0810/journey.mjs';

test('F0810T-5 ① 겹침 판정: 95%·2초의 경계', async () => {
  const { judgeOverlap } = await need('runner/compare-run.mjs', 'judgeOverlap');
  const span = (from, to) => ({ main_start: T0 + from, main_end: T0 + to });
  const judge = (payment, entry) => judgeOverlap({ payment, entry, mainS: 100 });
  assert.deepEqual(judge(span(0, 100_000), span(0, 100_000)), { ok: true, reasons: [], overlapS: 100 });
  // 시작 차이 2초(겹침은 98초라 95%는 지킨다). 어느 쪽이 늦어도 같다
  assert.equal(judge(span(0, 100_000), span(2_000, 102_000)).ok, true);
  for (const [p, e] of [[span(0, 100_000), span(2_001, 102_001)], [span(2_001, 102_001), span(0, 100_000)]]) {
    const r = judge(p, e);
    assert.equal(r.ok, false, '시작 차이 2,001ms');
    assert.ok(r.reasons.length > 0);
  }
  // 겹친 시간 95%(시작은 같고 한쪽이 먼저 끝났다)
  const edge = judge(span(0, 100_000), span(0, 95_000));
  assert.deepEqual([edge.ok, edge.overlapS], [true, 95]);
  assert.equal(judge(span(0, 100_000), span(0, 94_999)).ok, false);
  assert.equal(judge(span(0, 94_999), span(0, 100_000)).ok, false);
  // 하나도 겹치지 않으면 음수가 아니라 0이다. 표시가 없으면 겹쳤다고 하지 않는다
  const apart = judge(span(0, 100_000), span(100_500, 200_500));
  assert.deepEqual([apart.ok, apart.overlapS], [false, 0]);
  for (const broken of [undefined, {}, { main_start: T0 }, { main_start: T0, main_end: Number.NaN }]) assert.equal(judge(span(0, 100_000), broken).ok, false, JSON.stringify(broken));
});

const WARM_S = 40;
const MAIN_S = 30;
const compareArgs = async ({ entry = '100', maxRate = 800 } = {}) => {
  const { parseCompareArgs } = await import('../runner/split-compare.mjs');
  return parseCompareArgs(['--config', 'bundle', '--entry', entry, ...(entry === 'none' ? [] : ['--entry-max-rate', String(maxRate)]), '--rep', '2', '--warm', String(WARM_S), '--main', String(MAIN_S), '--run-id', 'r2-f0810']);
};

test('F0810T-5 ④ 계획은 일꾼 수·사용자 수·토큰을 채우고 메모리 합을 맞게 낸다', async () => {
  const { comparePlan } = await need('runner/compare-run.mjs', 'comparePlan');
  const { paymentVuPlan } = await need('runner/vu-plan.mjs', 'paymentVuPlan');
  const p = comparePlan(await compareArgs());
  // 한 사람이 한 번 결제한다: 300/s × (40 + 30)초 + 2
  assert.ok(p.payment.users >= 21_002 && p.payment.users <= 50_000, `${p.payment.users}`);
  assert.doesNotThrow(() => paymentVuPlan({ rate: 300, generators: p.payment.generators, memoryMi: p.payment.memoryMi }), '계획이 스스로 일꾼 수를 어긴다');
  // 진입은 한 사람이 토큰 하나다: 800/s × (40 + 30 + 여유 7)초 + 2(run.mjs prepareEntryTokens와 같은 셈)
  assert.ok(p.entry.tokens >= 61_602, `${p.entry.tokens}`);
  assert.equal(p.totalMemoryMi, p.payment.generators * p.payment.memoryMi + p.entry.generators * p.entry.memoryMi);
  const none = comparePlan(await compareArgs({ entry: 'none' }));
  assert.equal(none.entry, null);
  assert.equal(none.totalMemoryMi, none.payment.generators * none.payment.memoryMi);
});

/** k6 요약의 지표 하나씩 */
const counter = (count) => ({ type: 'counter', values: { count, rate: count / MAIN_S } });
const trend = (p99) => ({ type: 'trend', values: { avg: p99 / 2, min: 1, med: p99 / 2, max: p99, 'p(90)': p99, 'p(95)': p99, 'p(99)': p99, 'p(99.9)': p99 } });
const rate = (failed, total) => ({ type: 'rate', values: { passes: failed, fails: total - failed, rate: total === 0 ? 0 : failed / total } });
const mark = (name, at) => `${JSON.stringify({ kind: 'mark', name, at_ms: at })}\n`;
const point = (x) => (x.includes('/') ? Number(x.split('/')[0]) / Number(x.split('/')[1]) : Number(x));

/**
 * 무대 흉내. 부른 차례(calls)를 적고, 발생기는 자기 몫의 실행 구간만큼 부하를 낸 것처럼 k6 산출물을 돌려준다(한 벌로 나누면 부하가 준다).
 * o는 어긋나게 할 것이고, 기본은 조건을 모두 지킨 실행이다
 */
async function stage(o) {
  const { stepRecord } = await need('lib/journey.mjs', 'stepRecord');
  const s = { calls: [], seeds: [], pods: new Map(), files: {}, closed: [], cpuAt: [], goAt: null };
  const note = (name, arg) => s.calls.push(arg === undefined ? name : `${name} ${arg}`);
  let now = T0 - 60_000;
  let ids = 0;
  const share = (p) => point(p.segment.split(':')[1]) - point(p.segment.split(':')[0]);
  const output = (p, startMs, lines, metrics, over) => ({
    exit: 0,
    cpuAvgPct: 40,
    memMaxPct: 50,
    ...over,
    console: mark('main_start', startMs) + lines.map((l) => `${l}\n`).join('') + mark('main_end', startMs + MAIN_S * 1_000),
    summary: { root_group: { name: '', path: '', id: '', groups: [], checks: [] }, metrics: { dropped_iterations: counter(0), scenario_errors: counter(0), ...metrics } },
  });
  const paymentOut = (p) => {
    const startMs = s.goAt + WARM_S * 1_000;
    // 느린 발생기가 0번이 아니다: 첫 발생기 값만 쓰면 50ms로 보인다
    const slow = p.index === 0 ? 50 : 120;
    const total = Math.round((o.payPerS ?? 300) * MAIN_S * share(p));
    const attempts = [];
    for (let i = 0; i < total; i++) attempts.push(...journey({ startedMs: startMs + (i % 29_000), ms: { payment: slow, entry: 30 } }));
    const lines = o.dropJourney ? [] : logged(attempts);
    if (o.dropOneAccept && p.index === 0) lines.splice(lines.findIndex((r) => r.step === 'payment'), 1);
    const n = attempts.length / STEPS.length;
    const second = p.index === 1;
    return output(p, startMs, lines.map(stepRecord), {
      ...countsOf(attempts),
      dropped_iterations: counter(second ? (o.payDropped ?? 0) : 0),
      scenario_errors: counter(second ? (o.payErrors ?? 0) : 0),
      'http_reqs{phase:main,route:payment}': counter(n),
      'http_req_duration{phase:main,route:payment}': trend(slow),
      'http_req_failed{phase:main,route:payment}': rate(0, n),
    }, second ? o.payGen : {});
  };
  const entryOut = (p) => {
    const n = Math.round((o.entryPerS ?? 800) * MAIN_S * share(p));
    return output(p, s.goAt + WARM_S * 1_000 + (o.entryLateMs ?? 0), [], {
      entry_no_token: counter(p.index === 0 ? (o.noToken ?? 0) : 0),
      'http_reqs{phase:main,route:entry}': counter(n),
      'http_req_duration{phase:main,route:entry}': trend(p.index === 0 ? 60 : 40),
      'http_req_failed{phase:main,route:entry}': rate(0, n),
    }, o.entryGen);
  };
  s.deps = {
    now: () => now,
    sleep: async (ms) => void (now += ms),
    newEventId: () => `0193a4b2-7c1a-7d3e-9f40-6b2a8c1d5e7${ids++}`,
    memory: async () => ({ dockerMi: o.dockerMi ?? 65_536, stageMi: 12_288 }),
    lock: async () => note('lock'),
    unlock: async () => note('unlock'),
    activeEvents: async () => (note('activeEvents'), [...(o.leftover ?? []), ...s.seeds.map((x) => x.eventId).filter((e) => !s.closed.includes(e))]),
    openEvent: async (seed) => {
      note('open', seed.eventId);
      s.seeds.push(seed);
    },
    closeEvent: async (eventId) => {
      note('close', eventId);
      if (o.closeFails && eventId === s.seeds[0].eventId) throw new Error('회차를 끝내지 못했다');
      s.closed.push(eventId);
    },
    prepareTokens: async ({ eventId, need: n }) => (note('tokens', eventId), { made: o.tokensMade ?? n }),
    createGenerator: async (p) => {
      note('create', p.name);
      s.pods.set(p.name, p);
    },
    waitReady: async (name) => {
      note('ready', name);
      if (o.neverReady && s.pods.get(name).group === 'entry') throw new Error(`${name}이 준비되지 않았다`);
    },
    go: async () => {
      note('go');
      s.goAt = now;
    },
    readCpu: async () => {
      note('cpu');
      s.cpuAt.push(now);
      if (o.cpuLost && s.cpuAt.length === 2) return null;
      // 다시 시작한 파드와 새 파드는 뺀 깨끗한 무대
      return fixture(s.cpuAt.length === 1 ? 'cadvisor-before.txt' : 'cadvisor-after.txt').split('\n').filter((l) => !l.includes(POD_C) && !l.includes(POD_D)).join('\n');
    },
    collect: async (name) => {
      note('collect', name);
      const p = s.pods.get(name);
      if (o.dies === p.group && p.index === 0) return { exit: 107, cpuAvgPct: 40, memMaxPct: 50, console: '', summary: null };
      return p.group === 'payment' ? paymentOut(p) : entryOut(p);
    },
    removeGenerator: async (name) => note('remove', name),
    write: async (file, value) => void (s.files[file] = value),
  };
  s.at = (prefix) => s.calls.findIndex((c) => c.startsWith(prefix));
  s.all = (prefix) => s.calls.filter((c) => c.startsWith(prefix));
  s.group = (g) => [...s.pods.values()].filter((p) => p.group === g).sort((a, b) => a.index - b.index);
  return s;
}
async function compare(o = {}) {
  const { runCompare } = await need('runner/compare-run.mjs', 'runCompare');
  const s = await stage(o);
  try {
    s.result = await runCompare(await compareArgs(o), s.deps);
    s.run = s.result.run;
  } catch (e) {
    s.error = e;
  }
  return s;
}
const finished = (s, name = '') => assert.equal(s.error, undefined, `${name} ${s.error?.stack}`);
/** 던졌거나, 종료 코드가 0이 아니고 유효하지 않다 */
const assertNotSuccess = (s, name) => assert.ok(s.error !== undefined || (s.result.exitCode !== 0 && s.run?.valid !== true), `${name}: 실패가 성공으로 끝났다`);
/** 회차와 잠금이 정리됐고 발생기가 남지 않았다 */
function assertCleaned(s, name = '') {
  assert.deepEqual([...new Set(s.all('close').map((c) => c.slice(6)))].sort(), s.seeds.map((x) => x.eventId).sort(), `${name}: 연 회차를 모두 닫는다`);
  assert.deepEqual([...new Set(s.all('remove').map((c) => c.slice(7)))].sort(), [...s.pods.keys()].sort(), `${name}: 띄운 발생기를 모두 지운다`);
  assert.equal(s.all('unlock').length, 1, `${name}: 잠금을 한 번 푼다`);
  assert.ok(s.calls.lastIndexOf('unlock') > Math.max(...s.calls.map((c, i) => (c.startsWith('close') ? i : -1))), `${name}: 회차를 닫은 뒤에 잠금을 푼다`);
}

test('F0810T-5 ② 실행기는 파드가 모두 준비된 뒤 한 번만 시작을 알리고 회차 둘을 닫는다', async () => {
  const s = await compare();
  finished(s);
  assert.equal(s.all('lock').length, 1);
  assert.equal(s.at('lock'), 0);
  assert.equal(s.seeds.length, 2);
  assert.ok(s.at('activeEvents') >= 0 && s.at('activeEvents') < s.at('open'), '회차를 열기 전에 남은 회차를 본다');
  assert.equal(s.all('go').length, 1, '시작은 한 번이다');
  const go = s.at('go');
  assert.ok(s.group('payment').length > 0 && s.group('entry').length > 0);
  for (const name of s.pods.keys()) {
    const ready = s.calls.indexOf(`ready ${name}`);
    assert.ok(ready >= 0 && ready < go, `${name}을 기다리지 않고 시작했다`);
  }
  assert.ok(s.at('tokens') > s.at('open') && s.at('tokens') < go, '진입 토큰은 시작 전에 만든다');
  // CPU 표본은 본구간의 처음과 끝이다. 예열이나 시작 앞에서 재면 본구간의 값이 아니다
  assert.equal(s.cpuAt.length, 2);
  const [first, last] = s.cpuAt.map((t) => (t - s.goAt) / 1_000);
  assert.ok(first >= WARM_S - 1 && first <= WARM_S + 5, `첫 표본 ${first}초`);
  assert.ok(last >= WARM_S + MAIN_S - 5 && last <= WARM_S + MAIN_S + 5, `끝 표본 ${last}초`);
  assertCleaned(s);
});

test('F0810T-5 ② 진입 파드 준비가 실패하면 시작을 알리지 않고 회차 둘과 잠금을 정리한다', async () => {
  const s = await compare({ neverReady: true });
  assert.ok(s.seeds.length === 2 && s.pods.size > 0, '준비 단계까지 가지 않았다');
  assert.equal(s.all('go').length, 0);
  assertNotSuccess(s, '진입 파드 준비 실패');
  assertCleaned(s);
});

test('F0810T-5 ② 한 발생기가 죽거나 회차 닫기가 실패해도 나머지를 정리하고 성공으로 끝내지 않는다', async () => {
  for (const dies of ['payment', 'entry']) {
    const s = await compare({ dies });
    assert.equal(s.all('go').length, 1, dies);
    assertNotSuccess(s, dies);
    assertCleaned(s, dies);
  }
  const s = await compare({ closeFails: true });
  assert.equal(new Set(s.all('close')).size, 2, '하나를 못 닫아도 다른 하나를 닫는다');
  assert.equal(s.all('unlock').length, 1);
  assert.ok(s.error !== undefined || s.result.exitCode !== 0, '닫지 못한 회차가 남았는데 성공이라고 한다');
});

test('F0810T-5 ② 다른 실행의 회차가 남았거나 메모리가 모자라면 열지 않고, 남의 회차를 건드리지 않는다', async () => {
  const { comparePlan } = await need('runner/compare-run.mjs', 'comparePlan');
  const needMi = comparePlan(await compareArgs()).totalMemoryMi + 12_288;
  for (const o of [{ leftover: ['0193a4b2-0000-7000-8000-000000000001'] }, { dockerMi: needMi - 1 }]) {
    const s = await compare(o);
    assert.ok(s.error, `${JSON.stringify(o)}: 시작했다`);
    assert.deepEqual([s.seeds.length, s.all('close').length, s.all('create').length, s.all('go').length], [0, 0, 0, 0]);
    assert.equal(s.all('unlock').length, s.all('lock').length);
  }
  finished(await compare({ dockerMi: needMi }), '딱 맞는 메모리');
});

test('F0810T-5 ③ 진입 회차는 승인 상한 1·다른 묶음 이름으로 열고, 0%면 진입 회차와 발생기가 없다', async () => {
  const s = await compare();
  finished(s);
  const [entryEvent, payEvent] = ['entry', 'payment'].map((g) => s.group(g)[0].env.EVENT_ID);
  assert.notEqual(entryEvent, payEvent);
  const E = s.seeds.find((x) => x.eventId === entryEvent);
  const P = s.seeds.find((x) => x.eventId === payEvent);
  assert.equal(E.pgTps, 1, '진입 회차가 입장 자리를 나눠 가지면 결제할 사람의 차례가 밀린다');
  assert.match(E.pgKey, /^lt-[a-z0-9-]+$/);
  assert.notEqual(E.pgKey, P.pgKey);
  // 결제 회차의 입장은 지금 v1 payment와 같다(상한을 주지 않는다)
  assert.equal(P.pgTps, undefined);
  assert.deepEqual(s.all('tokens'), [`tokens ${entryEvent}`]);
  const envOf = (p) => [p.env.SCENARIO, Number(p.env.RATE), Number(p.env.WARM_S), Number(p.env.MAIN_S), p.env.EVENT_ID];
  for (const p of s.group('entry')) assert.deepEqual(envOf(p), ['v1-entry.js', 800, WARM_S, MAIN_S, entryEvent]);
  for (const p of s.group('payment')) {
    assert.deepEqual(envOf(p), ['v1-payment.js', 300, WARM_S, MAIN_S, payEvent]);
    // 일꾼 상한은 300/s × 8초 이상이다(k6에는 나누기 전의 합을 준다)
    assert.ok(Number(p.env.MAX_VUS) >= 2_400, `MAX_VUS ${p.env.MAX_VUS}`);
  }
  assert.deepEqual(s.run.events, { payment: payEvent, entry: entryEvent });
  assert.equal(s.run.entrySource, 'load');

  const none = await compare({ entry: 'none' });
  finished(none, '0%');
  assert.deepEqual([none.seeds.length, none.all('tokens').length, none.group('entry').length], [1, 0, 0]);
  assert.ok(none.group('payment').length > 0);
  assertCleaned(none, '0%');
});

test('F0810T-5 ④ 두 묶음의 실행 구간은 저마다 0~1을 빈틈없이 나눈다', async () => {
  // 진입 1,600/s면 발생기 하나에 800/s씩 둘이다(지금 entry-steps와 같은 몫)
  const s = await compare({ maxRate: 1_600, entryPerS: 1_600 });
  finished(s);
  for (const group of ['payment', 'entry']) {
    const list = s.group(group);
    assert.ok(list.length >= 2, `${group} 발생기 ${list.length}대`);
    const edges = list.map((p) => p.segment.split(':').map(point));
    assert.deepEqual([edges[0][0], edges.at(-1)[1]], [0, 1], group);
    for (let i = 1; i < edges.length; i++) assert.equal(edges[i][0], edges[i - 1][1], `${group} ${i}번째 틈`);
    // 모든 파드가 같은 나눔을 안다. k6는 차례 목록이 다르면 겹치거나 빠뜨린다
    for (const p of list) assert.deepEqual(p.sequence.split(',').map(point), [0, ...edges.map((e) => e[1])], `${p.name}의 차례 목록`);
  }
  assert.equal(s.pods.size, s.all('create').length, '발생기 이름이 겹치지 않는다');
  assert.equal(s.run.valid, true, JSON.stringify(s.run.reasons));
});

test('F0810T-6 ① 겹친 실행은 조건을 다 지키면 유효하고 합친 값으로 지표를 낸다', async () => {
  const s = await compare();
  finished(s);
  assert.deepEqual([s.run.valid, s.run.reasons, s.result.exitCode], [true, [], 0]);
  assert.deepEqual(s.files['comparison-run.json'], s.run, '돌려준 것과 적은 것이 같다');
  assert.deepEqual([s.run.experiment, s.run.config, s.run.entry, s.run.rep, s.run.runId], [{ id: 'split-3way', config: 'bundle' }, 'bundle', '100', 2, 'r2-f0810']);
  // 스로틀은 합본 파드들의 최댓값이다(0.25와 0.02)
  assert.deepEqual(s.run.metrics, { paymentP99Ms: 120, paymentErrorRate: 0, entryP99Ms: 60, entryErrorRate: 0, cpuThrottleRatio: 0.25 });
  for (const f of ['journey.json', 'stage-cpu.json']) assert.ok(s.files[f], `${f}을 남기지 않았다`);
  // 묶음 비교가 이 값을 그대로 읽는다
  const { compareExperiment } = await import('../runner/split-compare.mjs');
  assert.ok(!compareExperiment([s.run]).missing.some((m) => m.config === 'bundle' && m.entry === '100' && m.rep === 2));
});

test('F0810T-6 ① 진입 0% 실행은 여정 안의 진입 값으로 유효가 된다', async () => {
  const s = await compare({ entry: 'none' });
  finished(s);
  assert.deepEqual([s.run.valid, s.run.reasons], [true, []]);
  assert.equal(s.run.entrySource, 'journey');
  assert.deepEqual([s.run.metrics.entryP99Ms, s.run.metrics.entryErrorRate], [30, 0]);
  assert.equal(s.run.events.entry ?? null, null);
});

test('F0810T-6 ① 겹친 실행의 무효 조건마다 그 조건 하나만 어긴 실행이 무효이고 까닭을 적는다', async () => {
  const cases = [
    ['결제 접수가 계획의 98% 미만', { payPerS: 293 }, /결제 접수 도착률/],
    ['여정 기록이 없음', { dropJourney: true }, /여정 기록이 없다/],
    ['접수 기록 하나를 잃음', { dropOneAccept: true }, /여정 기록과 카운터가 다르다/],
    ['끝 CPU 표본을 못 읽음', { cpuLost: true }, /서버 CPU 표본 없음/],
    ['진입이 계획의 98% 미만', { entryPerS: 783 }, /진입 도착률/],
    ['보낼 토큰이 떨어짐', { noToken: 1 }, /사전 검증 토큰 부족/],
    ['진입이 2초 넘게 늦게 시작', { entryLateMs: 2_500 }, /본구간이 겹치지 않았다/],
    ['결제 발생기가 놓침', { payDropped: 1 }, /결제 발생기: /],
    ['결제 발생기 CPU 81%', { payGen: { cpuAvgPct: 81 } }, /결제 발생기: /],
    ['결제 시나리오 오류', { payErrors: 1 }, /시나리오 오류/],
    ['진입 발생기 메모리 91%', { entryGen: { memMaxPct: 91 } }, /진입 발생기: /],
  ];
  for (const [name, o, why] of cases) {
    const s = await compare(o);
    finished(s, name);
    assert.equal(s.run.valid, false, `${name}: 유효라고 한다`);
    assert.ok(s.run.reasons.some((r) => why.test(r)), `${name}: ${JSON.stringify(s.run.reasons)}`);
    assert.equal(s.files['comparison-run.json'].valid, false, name);
    assertCleaned(s, name);
  }
  // 경계: 딱 98%는 유효다(300 × 0.98 = 294, 800 × 0.98 = 784)
  const edge = await compare({ payPerS: 294, entryPerS: 784 });
  finished(edge, '98%');
  assert.deepEqual([edge.run.valid, edge.run.reasons], [true, []]);
  // 접수가 하나도 없으면 p99는 0이 아니다
  const dead = await compare({ payPerS: 0 });
  finished(dead, '접수 0건');
  assert.equal(dead.run.valid, false);
  assert.equal(dead.run.metrics?.paymentP99Ms ?? null, null);
});

test('F0810T-6 ① 시작 전에 만든 토큰이 모자라면 유효한 실행이 되지 않는다', async () => {
  const s = await compare({ tokensMade: 61_000 });
  assertNotSuccess(s, '토큰 부족');
  assert.match(s.error?.message ?? s.run.reasons.join('; '), /사전 검증 토큰/);
  assertCleaned(s);
});

test('F0810T-6 ② 실행 스위치가 없으면 아무것도 띄우지 않고, by-role 실행은 거절한다', () => {
  const out = mkdtempSync(join(tmpdir(), 'f0810t-'));
  // 잘못 구현돼 무대를 찾더라도 실제 클러스터에 닿지 않게 없는 이름을 준다
  const cli = (execute, config, dir) =>
    spawnSync(process.execPath, ['loadtest/run.mjs', 'v1', 'compare', '--config', config, '--entry', 'none', '--out', join(out, dir)], {
      cwd: ROOT,
      encoding: 'utf8',
      timeout: 60_000,
      env: { ...process.env, PEAKET_CLUSTER: 'f0810t-none', PEAKET_F0810_EXECUTE: execute },
    });
  try {
    for (const [execute, config, dir] of [['', 'bundle', 'a'], ['0', 'bundle', 'b'], ['', 'by-role', 'c']]) {
      const r = cli(execute, config, dir);
      assert.equal(r.status, 0, `${config}/${execute}: ${r.stderr}`);
      const plan = JSON.parse(readFileSync(join(out, dir, 'command.json'), 'utf8'));
      assert.deepEqual([plan.execute, plan.status], [false, '미실행']);
      assert.equal(existsSync(join(out, dir, 'comparison-run.json')), false);
    }
    const refused = cli('1', 'by-role', 'd');
    assert.notEqual(refused.status, 0, 'by-role을 무대 없이 실행했다고 한다');
    assert.match(refused.stderr, /by-role/);
    assert.equal(existsSync(join(out, 'd', 'comparison-run.json')), false);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
