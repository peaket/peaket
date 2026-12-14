// F-08-10-tools-2026-12-14(HOT-500, V-T18) 측정 도구 시험: 결제 여정 기록, 일꾼 수 확인, 확인 횟수 합치기, 서버 CPU 표본, 무효 조건.
// 묻는 것은 하나다: 도구가 틀린 값을 맞다고 하지 않는가. 세는 값은 답을 손으로 아는 작은 입력으로 본다. 겹치는 실행기는 f0810-overlap.test.mjs가 본다.
// 정본: docs/verification.md §3.8·§3.9('v1 경로', '발생기 지표와 무효 판정')·V-T18. 계획: docs/review/plans/F-08-10-tools-2026-12-14.md §2·§4·§5.
// Docker·kind·k6를 쓰지 않는다. 실행(저장소 뿌리): node --test loadtest/test/f0810-tools.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { counterKey, countsOf, fixture, isOk, journey, logged, need, POD_A, POD_B, POD_C, POD_D, POD_PG, rec, STEPS, T0, text } from './fixtures/f0810/journey.mjs';

const stepOf = (j, step) => j.steps.find((s) => s.step === step);

test('F0810T-1 ① V-T18 여정 요약은 단계마다 시도·성공·실패와 종류를 정확히 센다', async () => {
  const { summarizeJourney } = await need('lib/journey.mjs', 'summarizeJourney');
  const people = [
    ...Array.from({ length: 2 }, () => ({ failAt: 'preverify', status: 503, type: 'dependency-unavailable' })),
    ...Array.from({ length: 2 }, () => ({ failAt: 'entry', status: 503, type: 'dependency-unavailable' })),
    ...Array.from({ length: 3 }, () => ({ failAt: 'entry', status: 429, type: 'queue-request-limited' })),
    { failAt: 'hold', status: 409, type: 'seat-taken' },
    ...Array.from({ length: 12 }, () => ({})),
  ];
  assert.equal(people.length, 20);
  const attempts = people.flatMap((p) => journey(p));
  const j = summarizeJourney(logged(attempts), countsOf(attempts), { mainS: 8, rate: 2.5, mainStartMs: T0 - 1_000 });
  assert.deepEqual(j.steps.map((s) => s.step), STEPS, '단계는 여정 차례로 모두 나온다');
  const want = { preverify: [20, 18, 2], entry: [18, 13, 5], turn: [13, 13, 0], admission: [13, 13, 0], session: [13, 13, 0], hold: [13, 12, 1], order: [12, 12, 0], pay_start: [12, 12, 0], sim_auth: [12, 12, 0], payment: [12, 12, 0], confirm: [12, 12, 0] };
  for (const [step, counts] of Object.entries(want)) assert.deepEqual([stepOf(j, step).attempts, stepOf(j, step).ok, stepOf(j, step).failed], counts, step);
  // 많은 차례다. 같은 수끼리의 차례는 정하지 않는다
  assert.deepEqual(j.failures.map((f) => f.count), [3, 2, 2, 1]);
  assert.deepEqual(j.failures[0], { step: 'entry', status: 429, type: 'queue-request-limited', count: 3 });
  const rest = j.failures.slice(1).map((f) => `${f.step}/${f.status}/${f.type}/${f.count}`).sort();
  assert.deepEqual(rest, ['entry/503/dependency-unavailable/2', 'hold/409/seat-taken/1', 'preverify/503/dependency-unavailable/2']);
  assert.equal(j.firstBroken, 'preverify', '실패가 가장 많은 단계(entry)가 아니라 여정에서 먼저 무너진 단계다');
  assert.equal(j.acceptPerS, 1.5, '접수 12건 ÷ 8초');
});

test('F0810T-1 ② 실패가 1% 이하면 firstBroken은 null이고 접수 0건이면 p99는 null이다', async () => {
  const { summarizeJourney } = await need('lib/journey.mjs', 'summarizeJourney');
  const at = { mainS: 10, rate: 20, mainStartMs: T0 - 1 };
  const people = (total, failed) => Array.from({ length: total }, (_, i) => journey(i < failed ? { failAt: 'hold', status: 503, type: 'server-busy' } : {})).flat();
  const edge = people(200, 2);
  assert.equal(summarizeJourney(logged(edge), countsOf(edge), at).firstBroken, null, '정확히 1%(200 가운데 2)');
  const over = people(200, 3);
  assert.equal(summarizeJourney(logged(over), countsOf(over), at).firstBroken, 'hold', '1.5%');

  // 아무도 결제까지 못 갔다: 0으로 통과하지 않는다
  const none = Array.from({ length: 5 }, () => journey({ failAt: 'entry', status: 0 })).flat();
  const j = summarizeJourney(logged(none), countsOf(none), at);
  assert.equal(j.firstBroken, 'entry');
  assert.equal(j.acceptPerS, 0);
  assert.equal(j.confirmP99Ms, null);
  assert.deepEqual([stepOf(j, 'payment').attempts, stepOf(j, 'payment').p50Ms, stepOf(j, 'payment').p99Ms], [0, null, null]);
  const empty = summarizeJourney([], {}, at);
  assert.deepEqual([empty.confirmP99Ms, empty.acceptPerS, empty.failures, stepOf(empty, 'payment').p99Ms], [null, 0, [], null]);
});

test('F0810T-1 ② 백분위는 남긴 기록 모두에서 세고, 실패만 남기는 단계에는 시간을 지어내지 않는다', async () => {
  const { summarizeJourney } = await need('lib/journey.mjs', 'summarizeJourney');
  // 200건 가운데 셋은 끝 상태를 못 받고 3초에 포기했다. 포기한 것을 빼면 p99가 100ms로 보인다
  const attempts = Array.from({ length: 200 }, (_, i) => journey(i < 197 ? { ms: { confirm: 100, payment: 40 } } : { failAt: 'confirm', status: 0, ms: { confirm: 3_000, payment: 40 } })).flat();
  // 홀드 실패 하나는 1ms 만에 거절됐다. 성공한 홀드의 시간은 기록에 없으므로 이 값으로 백분위를 내면 거짓이다
  attempts.push(...journey({ failAt: 'hold', status: 503, ms: { hold: 1 } }));
  const j = summarizeJourney(logged(attempts), countsOf(attempts), { mainS: 10, rate: 20, mainStartMs: T0 - 1 });
  assert.equal(j.confirmP99Ms, 3_000);
  assert.deepEqual([stepOf(j, 'confirm').p50Ms, stepOf(j, 'confirm').p99Ms], [100, 3_000]);
  assert.deepEqual([stepOf(j, 'payment').p50Ms, stepOf(j, 'payment').p99Ms], [40, 40]);
  assert.deepEqual([stepOf(j, 'hold').p50Ms, stepOf(j, 'hold').p99Ms], [null, null]);
});

test('F0810T-1 ③ 본구간 앞에서 시작한 접수는 도착률에 넣지 않는다', async () => {
  const { summarizeJourney } = await need('lib/journey.mjs', 'summarizeJourney');
  // 본구간은 [T0, T0 + 10초)다. 접수를 시작한 때로 센다
  const pay = (offset, phase = 'main') => rec('payment', { phase, startedMs: T0 + offset });
  const attempts = [
    ...[-5_000, -200, -1].map((d) => pay(d, 'warm')),
    // 예열에 출발한 사람이 본구간에 접수했다: 본구간에 걸린 부하다. 이것을 빼면 여정이 몇 초인 실행은 늘 98%에 못 미친다
    pay(0, 'warm'),
    ...[1, 2_000, 4_000, 6_000, 8_000, 9_999].map((d) => pay(d)),
    ...[10_000, 12_000].map((d) => pay(d)),
  ];
  assert.equal(summarizeJourney(attempts, countsOf(attempts), { mainS: 10, rate: 1, mainStartMs: T0 }).acceptPerS, 0.7);
});

test('F0810T-1 ③ 예열에서 난 실패를 본구간 단계의 수에 섞지 않는다', async () => {
  const { summarizeJourney } = await need('lib/journey.mjs', 'summarizeJourney');
  const attempts = [...Array.from({ length: 6 }, () => journey({ phase: 'warm', startedMs: T0 - 9_000, failAt: 'preverify', status: 503 })), ...Array.from({ length: 10 }, () => journey())].flat();
  const j = summarizeJourney(logged(attempts), countsOf(attempts), { mainS: 10, rate: 1, mainStartMs: T0 - 1 });
  assert.deepEqual([stepOf(j, 'preverify').attempts, stepOf(j, 'preverify').failed], [10, 0]);
  assert.equal(j.firstBroken, null);
});

test('F0810T-1 ④ splitPaySteps는 남은 글을 그대로 넘기고 깨진 줄·모르는 단계·이상한 type을 거부한다', async () => {
  const { splitPaySteps, stepRecord } = await need('lib/journey.mjs', 'splitPaySteps', 'stepRecord');
  const { splitConsole } = await import('../runner/results.mjs');
  const mark = (name, at) => JSON.stringify({ kind: 'mark', name, at_ms: at });
  const other = [mark('main_start', T0), JSON.stringify({ kind: 'gate_scan', startedMs: T0, endedMs: T0 + 5, ok: true, result: 'ADMIT' }), mark('main_end', T0 + 9_000)];
  const steps = [rec('entry', { status: 429, type: 'queue-request-limited' }), rec('payment'), rec('hold', { status: 0, phase: 'warm' })];
  const lines = [other[0], stepRecord(steps[0]), other[1], '', stepRecord(steps[1]), stepRecord(steps[2]), other[2]];
  for (const eol of ['\n', '\r\n']) {
    const got = splitPaySteps(`${lines.join(eol)}${eol}`);
    assert.deepEqual(got.steps, steps);
    assert.deepEqual(splitConsole(got.rest), splitConsole(`${other.join('\n')}\n`));
  }
  // splitConsole은 이 종류를 여전히 모른다(다른 시나리오의 콘솔에 섞이면 드러난다)
  assert.throws(() => splitConsole(stepRecord(steps[1])), /모르는 종류/);

  const line = (o) => JSON.stringify({ ...rec('entry'), ...o });
  const { startedMs: _gone, ...noStart } = rec('entry');
  const bad = { '잘린 줄': '{"kind":"pay_step","step":"ent', '모르는 단계': line({ step: 'refund' }), '모르는 구간': line({ phase: 'prep' }), '이상한 type': line({ type: 'Bearer eyJhbGci.x' }), 'status가 글자': line({ status: '201' }), 'ms가 음수': line({ ms: -1 }), '칸이 빠짐': JSON.stringify(noStart), '칸이 더 있음': line({ detail: 'x' }) };
  for (const [name, b] of Object.entries(bad)) assert.throws(() => splitPaySteps(`${other[0]}\n${stepRecord(steps[1])}\n${b}\n`), (e) => e instanceof Error && e.message.includes('3번째 줄') && !e.message.includes('eyJ'), name);
});

test('F0810T-1 ④ 기록 한 줄에는 정한 칸만 있고 본문·토큰 꼴의 type은 none으로 바뀐다', async () => {
  const { stepRecord } = await need('lib/journey.mjs', 'stepRecord');
  const typeOf = (type) => JSON.parse(stepRecord(rec('entry', { status: 503, type }))).type;
  assert.equal(typeOf('dependency-unavailable'), 'dependency-unavailable');
  assert.equal(typeOf('https://peaket.example/problems/queue-request-limited'), 'queue-request-limited', 'Problem type의 끝 조각');
  for (const t of [undefined, null, '', 42, {}, 'about:blank', 'eyJhbGciOiJFUzI1NiJ9.eyJqdGkiOiIx.c2ln', 'user@example.com', '서버 오류', 'a'.repeat(65), 'Dependency Unavailable', 'https://peaket.example/problems/']) assert.equal(typeOf(t), 'none', String(t));
  assert.deepEqual(Object.keys(JSON.parse(stepRecord(rec('entry')))).sort(), ['kind', 'ms', 'phase', 'startedMs', 'status', 'step', 'type']);
  for (const o of [{ step: 'refund' }, { phase: 'prep' }, { status: 1000 }, { status: '201' }, { ms: -1 }, { ms: Number.NaN }, { startedMs: 1.5 }, { token: 'eyJhbGci' }]) assert.throws(() => stepRecord(rec('entry', o)), RangeError, JSON.stringify(o));
});

test('F0810T-2 ① 300/s 3대 2,048Mi는 시작 전에 거절하고 되는 메모리를 말한다', async () => {
  const { paymentVuPlan } = await need('runner/vu-plan.mjs', 'paymentVuPlan');
  // 2026-12-03 조건: 한 대에 100/s × 8초 = 800명이 있어야 하는데 2,048Mi × 0.6 ÷ 2Mi = 614명이다
  let err;
  assert.throws(() => paymentVuPlan({ rate: 300, generators: 3, memoryMi: 2_048 }), (e) => ((err = e), e?.name === 'UsageError'));
  const numbers = [...err.message.replace(/,/g, '').matchAll(/\d+/g)].map((m) => Number(m[0]));
  assert.ok(numbers.includes(186), `모자란 수(800 − 614)가 없다: ${err.message}`);
  assert.ok(numbers.includes(2_667), `되는 --memory-mi 값이 없다: ${err.message}`);
  assert.match(err.message, /--memory-mi/);
  assert.deepEqual(paymentVuPlan({ rate: 300, generators: 3, memoryMi: 2_667 }), { pre: 600, max: 800, need: 800 });
  assert.throws(() => paymentVuPlan({ rate: 300, generators: 3, memoryMi: 2_666 }), (e) => e?.name === 'UsageError', '1Mi 모자람');
  // 나누어떨어지지 않으면 올린다: 100 ÷ 3 × 8 = 266.7 → 267
  assert.equal(paymentVuPlan({ rate: 100, generators: 3, memoryMi: 2_048 }).need, 267);
});

test('F0810T-2 ② 유효했던 100/s 1대 3,072Mi는 그대로 통과한다', async () => {
  const { paymentVuPlan } = await need('runner/vu-plan.mjs', 'paymentVuPlan');
  // BAT-033 조건. 상한과 미리 만드는 수는 지금 식 그대로다(3,072 × 0.6 ÷ 2 = 921, 100/s × 6초)
  assert.deepEqual(paymentVuPlan({ rate: 100, generators: 1, memoryMi: 3_072 }), { pre: 600, max: 921, need: 800 });
});

/** run.mjs의 runV1 몸. kind 무대가 있어야 돌아서 잇는 자리만 글로 본다(행동은 f0810-overlap과 §7.1 측정) */
const runV1Body = () => {
  const run = text('loadtest', 'run.mjs');
  return run.slice(run.indexOf('async function runV1('), run.indexOf('export function entryVuPlan('));
};

test('F0810T-2 ③ v1 payment는 잠금과 발생기보다 먼저 일꾼 수를 확인한다', () => {
  const body = runV1Body();
  const at = body.indexOf('paymentVuPlan(');
  assert.ok(at > 0, 'runV1이 paymentVuPlan을 부르지 않는다');
  assert.ok(at < body.indexOf('await acquireLock('), '실행 잠금을 잡은 뒤에 확인한다');
  assert.ok(at < body.indexOf('generatorPod('), '발생기를 띄운 뒤에 확인한다');
});

test('F0810T-3 ① 세 발생기의 확인 횟수를 이름으로 더하고 한쪽에만 있는 이름도 남긴다', async () => {
  const { mergeSummaries } = await import('../runner/merge.mjs');
  const check = (name, passes, fails) => ({ name, path: `::${name}`, id: name.length.toString(16), passes, fails });
  const summary = (...checks) => ({ metrics: { http_reqs: { type: 'counter', values: { count: 1, rate: 1 } } }, root_group: { name: '', path: '', id: 'd41d8', groups: [], checks } });
  // 첫 요약은 2026-12-03 실행의 0번 발생기 값이고 나머지 둘은 손으로 정했다. 이름의 차례도 다르다
  const parts = [summary(check('사전 검증 201', 1_861, 373), check('진입 201', 535, 1_326)), summary(check('진입 201', 500, 1_400), check('사전 검증 201', 1_900, 300)), summary(check('사전 검증 201', 2_000, 0), check('결제 접수 202', 7, 4))];
  const before = JSON.stringify(parts);
  const merged = mergeSummaries(parts);
  const got = Object.fromEntries(merged.root_group.checks.map((c) => [c.name, [c.passes, c.fails]]));
  assert.deepEqual(got, { '사전 검증 201': [5_761, 673], '진입 201': [1_035, 2_726], '결제 접수 202': [7, 4] });
  assert.equal(merged.root_group.checks.length, 3, '같은 이름이 두 줄로 남지 않는다');
  assert.equal(JSON.stringify(parts), before, '입력은 바꾸지 않는다');
  assert.deepEqual(mergeSummaries([parts[0]]).root_group, parts[0].root_group, '하나면 지금과 같다');
  // 첫 요약에 확인이 없어도 뒤 요약의 것을 잃지 않는다
  const { root_group: _gone, ...bare } = parts[0];
  assert.deepEqual(mergeSummaries([bare, parts[2]]).root_group?.checks.map((c) => [c.name, c.passes, c.fails]), [['사전 검증 201', 2_000, 0], ['결제 접수 202', 7, 4]]);
});

test('F0810T-4 ① cAdvisor 글에서 파드별 CPU와 스로틀 비율을 낸다', async () => {
  const { parseCadvisor, stageCpuBetween } = await need('runner/stage-cpu.mjs', 'parseCadvisor', 'stageCpuBetween');
  const before = parseCadvisor(fixture('cadvisor-before.txt'));
  assert.deepEqual(before[POD_A].bundle, { cpuSeconds: 120.5, throttledSeconds: 3.25, periods: 4_000, throttledPeriods: 100 });
  assert.equal(before[POD_B].bundle.cpuSeconds, 120.05, '지수로 적은 값');
  // 컨테이너 이름이 빈 줄은 파드 전체의 합이다. 함께 세면 CPU가 두 배가 된다
  assert.deepEqual(Object.keys(before[POD_A]).sort(), ['bundle', 'proxy']);
  assert.deepEqual(Object.keys(before).sort(), [POD_A, POD_B, POD_C, POD_PG].sort());

  const got = stageCpuBetween(before, parseCadvisor(fixture('cadvisor-after.txt')), 60);
  const near = (x, want, why) => assert.ok(Math.abs(x - want) < 1e-9, `${why}: ${x} ≠ ${want}`);
  // A: (90 + 6)초 ÷ 60초, 기간 600 가운데 150이 스로틀이다. 켜진 뒤의 누적(250 ÷ 4,600)이 아니다
  near(got[POD_A].cores, 1.6, 'A');
  assert.equal(got[POD_A].throttleRatio, 0.25);
  near(got[POD_B].cores, 0.5, 'B');
  assert.equal(got[POD_B].throttleRatio, 0.02);
  // 한도가 없는 컨테이너는 스로틀 칸이 없다. 0이 아니라 모름이다
  near(got[POD_PG].cores, 1, 'PG');
  assert.equal(got[POD_PG].throttleRatio, null);
  // 다시 시작한 파드(카운터가 줄었다)와 새로 생긴 파드
  for (const pod of [POD_C, POD_D]) {
    assert.deepEqual([got[pod].cores, got[pod].throttleRatio], [null, null], pod);
    assert.ok(typeof got[pod].why === 'string' && got[pod].why.length > 0, `${pod}: 까닭이 없다`);
  }
  const gone = stageCpuBetween(before, {}, 60);
  assert.deepEqual([gone[POD_A].cores, gone[POD_A].throttleRatio], [null, null], '사라진 파드를 빠뜨리지 않는다');
});

test('F0810T-4 ② 읽지 못한 글을 빈 값으로 넘기지 않고, --stage-cpu는 v1 payment가 받는다', async () => {
  const { parseCadvisor } = await need('runner/stage-cpu.mjs', 'parseCadvisor');
  for (const bad of ['', 'Error from server (ServiceUnavailable): the server is currently unable to handle the request', '# HELP x y\n# TYPE x counter\n']) assert.throws(() => parseCadvisor(bad), Error, JSON.stringify(bad));
  const { parseArgs } = await import('../runner/args.mjs');
  const base = ['payment', '--users', '9002', '--rate', '100', '--warm', '30', '--main', '60', '--memory-mi', '3072'];
  assert.equal(parseArgs(['v1', ...base, '--stage-cpu']).stageCpu, true);
  assert.ok(!parseArgs(['v1', ...base]).stageCpu);
  assert.throws(() => parseArgs(['v0', ...base, '--stage-cpu']), (e) => e?.name === 'UsageError');
});

test('F0810T-6 ① 결제 실행의 더한 무효 조건마다 그 조건 하나만 어긴 실행이 무효이고, 다 지키면 유효다', async () => {
  const { journeyProblems, summarizeJourney } = await need('lib/journey.mjs', 'journeyProblems', 'summarizeJourney');
  // 계획 10/s × 10초 = 100건. 98건이면 정확히 98%다
  const make = (n) => Array.from({ length: n }, (_, i) => journey({ startedMs: T0 + i })).flat();
  const problems = (attempts, o = {}) => {
    const steps = o.steps ?? logged(attempts);
    const counts = o.counts ?? countsOf(attempts);
    return journeyProblems({ steps, counts, journey: summarizeJourney(steps, counts, { mainS: 10, rate: 10, mainStartMs: T0 }), rate: 10, ...('stageCpu' in o ? { stageCpu: o.stageCpu } : {}) });
  };
  const good = make(98);
  const cpu = { [POD_A]: { cores: 1, throttleRatio: 0.1 }, [POD_PG]: { cores: 1, throttleRatio: null } };
  assert.deepEqual(problems(good), []);
  assert.deepEqual(problems(good, { stageCpu: cpu }), [], '한도 없는 파드의 스로틀은 몰라도 된다');

  const only = (got, re, name) => {
    assert.equal(got.length, 1, `${name}: ${JSON.stringify(got)}`);
    assert.match(got[0], re, name);
  };
  only(problems(make(97)), /결제 접수 도착률 9\.7\/s\(계획 10\/s의 98% 미만\)/, '97%');
  // 결제 접수 줄 하나가 사라졌다. 도착률은 지키게 100건에서 하나를 뺀다
  const hundred = make(100);
  const missing = logged(hundred);
  missing.splice(missing.findIndex((r) => r.step === 'payment'), 1);
  only(problems(hundred, { steps: missing }), /여정 기록과 카운터가 다르다/, '접수 기록 하나를 잃음');
  // 실패한 단계를 기록에서 빠뜨렸다(카운터에는 있다). 까닭을 가리려고 만든 기록이 까닭을 숨긴다
  const withFail = [...hundred, ...journey({ failAt: 'hold', status: 503, type: 'server-busy' })];
  assert.deepEqual(problems(withFail), [], '홀드 실패 하나는 이 조건들의 무효가 아니다');
  only(problems(withFail, { steps: logged(withFail).filter(isOk) }), /여정 기록과 카운터가 다르다/, '홀드 실패를 기록하지 않음');
  only(problems(good, { stageCpu: null }), /서버 CPU 표본 없음/, 'CPU 표본을 못 읽음');
  only(problems(good, { stageCpu: { ...cpu, [POD_C]: { cores: null, throttleRatio: null, why: '다시 시작했다' } } }), /서버 CPU 표본 없음/, '한 파드의 값이 없음');
  assert.ok(problems([], { steps: [], counts: {} }).some((r) => /여정 기록이 없다/.test(r)), '기록이 하나도 없음');
  // 카운터가 요약에 아예 없으면(꼬리표 기준선을 빠뜨림) 맞춰 볼 수 없다. 같다고 하지 않는다
  const { [counterKey('main', 'payment', true)]: _key, ...noCounter } = countsOf(hundred);
  assert.ok(problems(hundred, { counts: noCounter }).length > 0, '카운터가 없는데 유효라고 한다');
});

test('F0810T-6 ① v1 payment는 여정 사유를 장부 판정에 넣고 journey.json을 장부에 싣는다', () => {
  const body = runV1Body();
  const at = body.indexOf('journeyProblems(');
  const record = body.indexOf('if (a.record)');
  assert.ok(at > 0, 'runV1이 journeyProblems를 부르지 않는다');
  assert.ok(at < record, '장부에 적은 뒤에 판정한다');
  // 받은 사유로 판정을 무효로 바꾼다(있는 진입 시행·정지 기록 사유와 같은 꼴)
  const held = /const (\w+) = journeyProblems\(/.exec(body)?.[1];
  assert.ok(held, '사유를 받지 않고 버린다');
  assert.ok(body.slice(at, record).includes(`generator.judge = { valid: false, reasons: [...generator.judge.reasons, ...${held}] }`), '사유를 장부 판정에 넣지 않는다');
  const extras = /const extras = \[([^\]]*)\]/.exec(body)?.[1] ?? '';
  for (const f of ['journey.json', 'stage-cpu.json']) assert.ok(extras.includes(`'${f}'`), `장부에 ${f}이 없다`);
  assert.ok(body.includes('firstBroken'), 'notes에 먼저 무너진 단계를 적지 않는다');
});
