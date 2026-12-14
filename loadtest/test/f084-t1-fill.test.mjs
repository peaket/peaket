// F-08-4-t1-2026-12-14(MSR-040) 측정 도구 시험: 모자란 사전 검증 토큰 채우기, 토큰 만료, 가장 짧은 라운드 여유, 순수 선착순 기준선.
//
// 정본: docs/adr/0459-shuffle-root-before-round-and-plain-fifo-baseline.md 결정 1·6, docs/features/queue-admission.md §2 '루트를 공시할 시간'·§11 Q-T23,
//       사전 검증 토큰 수명 15분(queue-admission.md §3 '사전 검증'). 측정 사실(토큰 99,994·97,053): docs/review/measurements/F-08-4-ordering.md §5.
// 계획: docs/review/plans/F-08-4-t1-2026-12-14.md §3.7·§4.5. Docker·kind·k6를 쓰지 않는다. 시각은 넘겨받은 nowMs로만 흐른다.
// 실행(저장소 뿌리): node --test loadtest/test/f084-t1-fill.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const text = (...parts) => readFileSync(join(ROOT, ...parts), 'utf8');
const ordering = () => import('../runner/ordering.mjs');
/** 글에 그 꼴이 있는지 본다(assert.match는 실패할 때 파일 전체를 찍는다) */
const hasForm = (source, re, message) => assert.ok(re.test(source), message);
const need = (m, name) => {
  assert.equal(typeof m[name], 'function', `loadtest/runner/ordering.mjs에 ${name} 함수가 없다`);
  return m[name];
};

const lines = (ids, tag = 't') => ids.map((i) => JSON.stringify({ i, token: `${tag}-${i}` })).join('\n');
const range = (start, n) => Array.from({ length: n }, (_, k) => start + k);

/** 회차마다 만든 수를 정해 두는 k6 흉내. 'throw'면 그 회차가 실패한다 */
function passes(made, startMs = 1_000_000) {
  const state = { now: startMs, plans: [], attempts: [] };
  return {
    state,
    nowMs: () => state.now,
    runPass: async (plan, attempt) => {
      state.plans.push(plan);
      state.attempts.push(attempt);
      state.now += 60_000;
      const n = made[state.plans.length - 1];
      if (n === undefined) throw new Error(`부르지 않아야 할 회차다: ${state.plans.length}`);
      if (n === 'throw') throw new Error('k6 종료 코드 137');
      return lines(range(plan.start, n), `p${state.plans.length}`);
    },
  };
}

test('MSR-040 ⑰ 모자란 토큰을 다음 회차가 채운다', async () => {
  const fill = need(await ordering(), 'fillOrderingTokens');
  for (const [first, second, rate] of [[99_994, 6, 6], [97_053, 2_947, 500]]) {
    const k6 = passes([first, second]);
    const out = await fill({ need: 100_000, start: 0, rate: 1_000, runPass: k6.runPass, nowMs: k6.nowMs });
    assert.equal(out.rows.size, 100_000, `${first}개 다음 회차`);
    assert.deepEqual(k6.state.plans, [
      { start: 0, total: 100_000, rate: 1_000 },
      { start: 100_000, total: second, rate },
    ]);
    assert.equal(out.attempts.length, 2);
    assert.equal(out.attempts.at(-1).made, 100_000);
    // 회차마다 번호 구간이 겹치지 않는다: 둘째 회차의 첫 사람은 10만 번부터다
    assert.equal(out.rows.get(0), 'p1-0');
    assert.equal(out.rows.get(100_000), 'p2-100000');
    assert.equal(out.firstAtMs, 1_000_000, '가장 먼저 만든 토큰의 나이는 첫 회차를 시작한 때부터다');
  }
  // 한 번에 다 만들면 다음 회차를 부르지 않는다
  const once = passes([50]);
  const all = await fill({ need: 50, start: 7_000, rate: 2_000, runPass: once.runPass, nowMs: once.nowMs });
  assert.deepEqual([...all.rows.keys()], range(7_000, 50));
  assert.equal(once.state.plans.length, 1);
});

test('MSR-040 ⑰ 한 회차가 실패해도 다음 회차가 채우고 같은 번호는 먼저 만든 토큰이 이긴다', async () => {
  const fill = need(await ordering(), 'fillOrderingTokens');
  const k6 = passes(['throw', 60, 40]);
  const out = await fill({ need: 100, start: 0, rate: 1_000, runPass: k6.runPass, nowMs: k6.nowMs });
  assert.equal(out.rows.size, 100);
  assert.deepEqual(k6.state.plans.map((p) => [p.start, p.total]), [[0, 100], [100, 100], [200, 40]]);
  assert.equal(out.attempts.length, 3);
  // 실패한 회차는 0개로 적고 까닭을 남긴다
  assert.equal(out.attempts[0].made, 0);
  assert.match(String(out.attempts[0].error), /137/);
  assert.ok(!out.attempts[1].error);
  assert.equal(out.firstAtMs, 1_060_000, '토큰이 하나도 없는 회차는 나이를 세지 않는다');

  // 결과 파일에 같은 사람이 두 번 나오면 한 명으로 세고, 모자란 만큼 다시 만든다
  let call = 0;
  const dup = await fill({
    need: 4,
    start: 0,
    rate: 10,
    nowMs: () => 5,
    runPass: async (plan) => ((call += 1) === 1 ? `${lines([0, 1, 1, 2])}\n${lines([2], 'later')}` : lines(range(plan.start, plan.total), 'again')),
});
  assert.equal(call, 2);
  assert.deepEqual([...dup.rows], [[0, 't-0'], [1, 't-1'], [2, 't-2'], [4, 'again-4']]);
});

test('MSR-040 ⑰ 네 번 다 모자라면 만든 수와 필요한 수를 적어 던지고 다섯째 회차를 부르지 않는다', async () => {
  const fill = need(await ordering(), 'fillOrderingTokens');
  const k6 = passes([99_990, 2, 1, 1]);
  await assert.rejects(fill({ need: 100_000, start: 0, rate: 1_000, runPass: k6.runPass, nowMs: k6.nowMs }), (e) => {
    assert.ok(e instanceof Error);
    for (const part of ['99994', '100000']) assert.ok(e.message.replace(/,/g, '').includes(part), `오류 글에 ${part}이 없다: ${e.message}`);
    return true;
});
  assert.equal(k6.state.plans.length, 4);
  assert.deepEqual(k6.state.plans.map((p) => p.start), [0, 100_000, 200_000, 300_000]);
  // 모두 실패해도 같다(빈 결과가 통과로 새지 않는다)
  const dead = passes(['throw', 'throw', 'throw', 'throw']);
  await assert.rejects(fill({ need: 10, start: 0, rate: 1_000, runPass: dead.runPass, nowMs: dead.nowMs }), /10/);
  assert.equal(dead.state.plans.length, 4);
});

test('MSR-040 ⑱ 먼저 만든 토큰이 측정 중에 만료되면 시작하지 않는다', async () => {
  const problem = need(await ordering(), 'tokenAgeProblem');
  const firstAtMs = 1_794_000_000_000;
  // 수명 15분(900,000ms), 본구간 끝 뒤 여유 30초: 끝이 14분 30초(870,000ms)까지면 된다
  assert.equal(problem({ firstAtMs, endAtMs: firstAtMs + 870_000 }), null);
  const late = problem({ firstAtMs, endAtMs: firstAtMs + 870_001 });
  assert.equal(typeof late, 'string');
  assert.ok(late.length > 0);
  // 기본값을 쓰지 않는 경우에도 같은 식이다
  assert.equal(problem({ firstAtMs, endAtMs: firstAtMs + 70, ttlMs: 100, marginMs: 30 }), null);
  assert.equal(typeof problem({ firstAtMs, endAtMs: firstAtMs + 71, ttlMs: 100, marginMs: 30 }), 'string');
});

test('MSR-040 ⑲ 가장 짧은 라운드 여유의 오픈 시각을 고른다', async () => {
  const tight = need(await ordering(), 'tightOrderingOpen');
  // 실제 quicknet 값과 다른 시험 값. 코드 상수를 그대로 쓰면 상수가 틀린 결함을 숨긴다
  const drand = { genesisMs: 1_000_000, periodMs: 10_000, minDelayMs: 3_000 };
  /** 제품 drandRoundAfter와 같은 식(시험이 따로 계산한다) */
  const leadOf = (atMs) => drand.genesisMs + Math.ceil((atMs + drand.minDelayMs - drand.genesisMs) / drand.periodMs) * drand.periodMs - atMs;
  for (const offset of [0, 1, 6_949, 6_950, 6_951, 7_000, 7_001, 9_999, 23_456]) {
    const earliestMs = drand.genesisMs + offset;
    const open = tight({ ...drand, earliestMs });
    assert.ok(open >= earliestMs, `+${offset}: 가장 이른 시각보다 이르다`);
    assert.ok(leadOf(open) >= 3_000 && leadOf(open) < 3_050, `+${offset}: 여유 ${leadOf(open)}ms`);
    for (let t = earliestMs; t < open; t += 1) assert.ok(!(leadOf(t) >= 3_000 && leadOf(t) < 3_050), `+${offset}: 더 이른 ${t}가 있다`);
  }
  assert.equal(tight({ ...drand, earliestMs: drand.genesisMs }), drand.genesisMs + 6_951);
  // 이미 그 창 안이면 그대로 둔다
  assert.equal(tight({ ...drand, earliestMs: drand.genesisMs + 7_000 }), drand.genesisMs + 7_000);
  assert.equal(tight({ ...drand, earliestMs: drand.genesisMs + 7_001 }), drand.genesisMs + 16_951);
  // 창의 폭은 인자다
  assert.equal(tight({ ...drand, earliestMs: drand.genesisMs, slackMs: 1 }), drand.genesisMs + 7_000);
});

test('MSR-040 ⑲ 라운드 여유는 인자로 고르고 처음 값은 안전한 쪽이다', async () => {
  const { parseArgs } = await import('../runner/args.mjs');
  const base = ['v1', 'ordering', '--cell', 'hybrid', '--users', '1000', '--batch-users', '100', '--out', '.cache/x'];
  assert.equal(parseArgs(base).roundGap, 'safe');
  assert.equal(parseArgs([...base, '--round-gap', 'safe']).roundGap, 'safe');
  assert.equal(parseArgs([...base, '--round-gap', 'min']).roundGap, 'min');
  for (const bad of [['--round-gap'], ['--round-gap', 'max'], ['--round-gap', '3000']]) assert.throws(() => parseArgs([...base, ...bad]), Error, bad.join(' '));
  const run = text('loadtest', 'run.mjs');
  hasForm(run, /tightOrderingOpen\s*\(/, 'run.mjs가 tightOrderingOpen을 부르지 않는다');
  hasForm(run, /roundGap/, 'run.mjs가 --round-gap을 쓰지 않는다');
});

test('MSR-040 ⑳ 기준선 셀은 시험 값을 켠 무대에서만 잰다', async () => {
  const problem = need(await ordering(), 'orderingStageProblem');
  for (const pub of [{}, { plainFifo: undefined }, { plainFifo: 'false' }, { plainFifo: '' }, { plainFifo: '1' }]) {
    const why = problem('none', pub);
    assert.equal(typeof why, 'string', JSON.stringify(pub));
    // 다시 올리는 명령을 알려 준다
    assert.match(why, /cluster\.mjs v1\b.*--plain-fifo/, why);
  }
  assert.equal(problem('none', { plainFifo: 'true' }), null);
  for (const cell of ['hybrid', 'fifo', 'prequeue']) for (const pub of [{}, { plainFifo: 'true' }, { plainFifo: 'false' }]) assert.equal(problem(cell, pub), null, `${cell} ${JSON.stringify(pub)}`);
});

test('MSR-040 ⑳ 실행기가 판정 함수를 쓰고 기준선을 무조건 거절하지 않는다', () => {
  // 실행기는 무대가 있어야 돈다. 여기서는 잇는 자리만 글로 본다
  const run = text('loadtest', 'run.mjs');
  for (const name of ['orderingStageProblem', 'fillOrderingTokens', 'tokenAgeProblem']) hasForm(run, new RegExp(`${name}\\s*\\(`), `run.mjs가 ${name}을 부르지 않는다`);
  assert.ok(!/===\s*'none'\)\s*throw/.test(run), 'none 셀을 무조건 던지는 자리가 남았다');
  // 까닭이 있으면 멈춘다(받아 두고 버리지 않는다)
  for (const name of ['orderingStageProblem', 'tokenAgeProblem']) {
    const held = new RegExp(`const (\\w+) = ${name}\\s*\\([\\s\\S]*?\\);\\s*if \\((\\w+)(?: !== null)?\\) throw new \\w*Error\\((?:\`[^\`]*\\$\\{)?(\\w+)`).exec(run);
    assert.ok(held, `run.mjs가 ${name}의 까닭으로 멈추지 않는다(const 까닭 = ${name}(…); if (까닭) throw new Error(까닭))`);
    assert.equal(held[2], held[1]);
    assert.equal(held[3], held[1]);
  }
  // 토큰 만료는 k6를 시작하기 전에 본다
  assert.ok(run.indexOf('tokenAgeProblem(', run.indexOf('async function runOrdering')) < run.indexOf('step(`k6 ${nGen}대(배치', run.indexOf('async function runOrdering')), 'k6를 시작한 뒤에 만료를 본다');
});

test('MSR-040 ⑳ 실행 계획은 시험 값을 켠 무대에서 기준선을 --baseline으로 잰다', () => {
  const plan = JSON.parse(text('loadtest', 'plan', 'f084-plan.json'));
  const commands = plan.runs.flatMap((r) => r.commands);
  const stage = commands.filter((c) => c.includes('tools/local/cluster.mjs') && c.includes('v1'));
  assert.ok(stage.length > 0);
  assert.ok(stage.some((c) => c.includes('--plain-fifo')), '무대 명령에 --plain-fifo가 없다');
  const none = commands.filter((c) => c.includes('ordering') && c[c.indexOf('--cell') + 1] === 'none');
  assert.ok(none.length > 0, 'none 셀 실행이 없다');
  for (const c of none) assert.ok(c.includes('--baseline'), `--baseline 없는 none 실행: ${c.join(' ')}`);
});
