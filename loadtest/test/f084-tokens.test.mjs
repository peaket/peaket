// MSR-040-tokens-2026-12-24(MSR-040, F-08-4) 측정 도구 시험: 10만 명 사전 검증 토큰을 남은 시간 안에서 끝까지 채운다.
//
// 측정 사실(R-1125, docs/review/measurements/F-08-4-ordering.md §0·§7): 회차마다 만드는 비율이 21%~100%로 흔들렸고(none r1 첫 회차 20,646/100,000),
// 네 회차에서 멈춘 fifo r2(99,920)·r3(90,571)은 토큰 수명(15분)이 남았는데도 시작하지 못했다.
// 정본: 사전 검증 토큰 수명 15분(docs/features/queue-admission.md §3 '사전 검증'), docs/verification.md §3.5. Docker·kind·k6를 쓰지 않는다. 시각은 넘겨받은 nowMs로만 흐른다.
// 실행(저장소 뿌리): node --test loadtest/test/f084-tokens.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fillOrderingTokens, tokenBudgetMs, tokenPassStats } from '../runner/ordering.mjs';
import { K6_STATE, loadScenario } from './k6-stub.mjs';

const T0 = 1_797_461_300_000;

/** 회차마다 계획한 수 가운데 yields 비율만 만드는 흉내. 회차 시간은 계획(수 ÷ 속도 + 1초)대로 흐른다 */
function flaky(yields) {
  const state = { now: T0, plans: [] };
  return {
    state,
    nowMs: () => state.now,
    runPass: async (plan) => {
      const share = yields[Math.min(state.plans.length, yields.length - 1)];
      state.plans.push(plan);
      state.now += (Math.ceil(plan.total / plan.rate) + 1) * 1000;
      const n = Math.floor(plan.total * share);
      const lines = Array.from({ length: n }, (_, k) => JSON.stringify({ i: plan.start + k, token: `t${plan.start + k}` })).join('\n');
      return { text: lines, stats: { made: n, dropped: plan.total - n } };
    },
  };
}
const run = (k6, o) => fillOrderingTokens({ need: 1000, start: 0, rate: 10, runPass: k6.runPass, nowMs: k6.nowMs, ...o });

test('MSR-040 ㉑ 네 회차에서 모자라도 토큰 수명이 남았으면 계속 만들어 채운다', async () => {
  // 1/100 규모의 fifo r3: 네 회차 뒤 90% 남짓에서 멈춘 실행이다
  const yields = [0.2, 0.4, 0.5, 0.62, 0.9, 1];
  await assert.rejects(run(flaky(yields), {}), /모자란다: 908 < 1000/, '옛 상한(네 회차)이면 모자란다(재현)');

  const k6 = flaky(yields);
  const out = await run(k6, { maxAttempts: 20, budgetMs: 400_000 });
  assert.equal(out.rows.size, 1000);
  assert.equal(k6.state.plans.length, 6);
  assert.equal(new Set(out.rows.keys()).size, 1000);
  assert.equal(out.firstAtMs, T0);
  // 회차마다 왜 모자랐는지 남는다
  assert.deepEqual(out.attempts[0].stats, { made: 200, dropped: 800 });
});

test('MSR-040 ㉑ 남은 시간에 끝나지 않을 회차는 시작하지 않고 까닭을 적어 멈춘다', async () => {
  const k6 = flaky([0.5]);
  // 첫 회차 101초, 둘째 회차는 500개 ÷ 10/s = 51초가 필요하다. 151초면 1초 모자란다
  await assert.rejects(run(k6, { maxAttempts: 20, budgetMs: 151_000 }), (e) => {
    assert.match(e.message, /500 < 1000/);
    assert.match(e.message, /토큰 수명/);
    assert.match(e.message, /놓침 500/);
    return true;
  });
  assert.equal(k6.state.plans.length, 1);
  // 딱 맞으면 시작한다
  const fits = flaky([0.5, 1]);
  assert.equal((await run(fits, { maxAttempts: 20, budgetMs: 152_000 })).rows.size, 1000);
});

test('MSR-040 ㉑ 한 개도 못 만든 회차가 세 번 이어지면 서버가 죽은 것으로 보고 멈춘다', async () => {
  const dead = flaky([0]);
  await assert.rejects(run(dead, { maxAttempts: 20, maxEmpty: 3, budgetMs: 1e9 }), /0 < 1000.*3번 이어/s);
  assert.equal(dead.state.plans.length, 3);
  // 사이에 만들어진 회차가 있으면 다시 센다
  const mixed = flaky([0, 0, 0.5, 0, 0, 1]);
  assert.equal((await run(mixed, { maxAttempts: 20, maxEmpty: 3, budgetMs: 1e9 })).rows.size, 1000);
});

test('MSR-040 ㉑ 회차가 오류로 끝나도 그때까지 만든 토큰은 버리지 않는다', async () => {
  let call = 0;
  const out = await fillOrderingTokens({
    need: 3,
    start: 0,
    rate: 10,
    nowMs: () => T0,
    runPass: async (plan) => ((call += 1) === 1 ? { text: '{"i":0,"token":"a"}\n{"i":1,"token":"b"}\n{"i":2,"tok', stats: null, error: 'exec 끊김' } : { text: `{"i":${plan.start},"token":"c"}` }),
  });
  assert.deepEqual([...out.rows], [[0, 'a'], [1, 'b'], [3, 'c']]);
  assert.equal(out.attempts[0].error, 'exec 끊김');
});

test('MSR-040 ㉑ 만들 수 있는 시간은 수명 15분에서 오픈까지와 본구간을 뺀 값이다', () => {
  // 900 − 여유 30 − 토큰 뒤 오픈까지 60 − 본구간 47 = 763초
  assert.equal(tokenBudgetMs({ untilOpenMs: 60_000, mainMs: 47_000 }), 763_000);
  // 로비 셀은 로비 500초가 끼어 짧다
  assert.equal(tokenBudgetMs({ untilOpenMs: 560_000, mainMs: 2_000 }), 308_000);
  assert.throws(() => tokenBudgetMs({ untilOpenMs: 900_000, mainMs: 2_000 }), /수명/);
});

test('MSR-040 ㉒ 회차 로그의 마지막 요약 줄에서 만든 수와 못 만든 까닭을 읽는다', () => {
  const line = '{"kind":"token_pass","made":7,"dropped":2,"failed":{"http_503":1}}';
  assert.deepEqual(tokenPassStats(`time="..." level=warning msg="Insufficient VUs"\n${line}\n`), { made: 7, dropped: 2, failed: { http_503: 1 } });
  for (const bad of ['', 'k6 죽음', '{"kind":"other"}', undefined]) assert.equal(tokenPassStats(bad), null);
});

test('MSR-040 ㉒ 토큰 시나리오가 응답마다 만든 수와 못 만든 까닭을 센다', async () => {
  const m = await loadScenario('v1-entry-tokens.js', {
    env: { EVENT_ID: '01920000-0000-7000-8000-000000000001', TOKENS_TOTAL: '5', TOKENS_START: '100', TOKENS_RATE: '5', RUN_TAG: 'tokt' },
    files: { '/work/users.json': '["v1"]' },
  });
  const replies = [
    { status: 201, body: '{"preverifyToken":"tok"}' },
    { status: 503, body: '{}' },
    { status: 429, body: '{}' },
    { status: 0, body: '' },
    { status: 201, body: '{}' },
  ];
  K6_STATE.request = () => replies[K6_STATE.exec.scenario.iterationInTest];
  for (let i = 0; i < 7; i += 1) {
    K6_STATE.exec.scenario.iterationInTest = i;
    m.tokens();
  }
  assert.equal(K6_STATE.requests.length, 5, '필요한 수를 넘은 반복은 요청하지 않는다');
  assert.deepEqual(K6_STATE.logs, ['{"i":100,"token":"tok"}']);
  const { stdout } = m.handleSummary({ metrics: { ...K6_STATE.metrics(), dropped_iterations: { values: { count: 4 } } } });
  assert.deepEqual(tokenPassStats(stdout), { made: 1, dropped: 4, failed: { http_503: 1, http_429: 1, no_response: 1, bad_body: 1 } });
});
