// FIX-entry-steps-prep-2026-12-24(MSR-020) 진입 단계의 토큰 준비 시험: 시나리오가 실제로 내는 글을 실행 도구가 읽는다.
// c1de2f456부터 v1-entry-tokens.js는 'prep' 요약 줄을 내지 않는데 실행 도구는 그 줄을 기다려 v1 entry-steps가 늘 멈췄다.
// 정본: docs/verification.md §3.3, 계획 docs/review/plans/F-08-2.md 6.3. Docker·k6를 쓰지 않는다.
// 실행(저장소 뿌리): node --test loadtest/test/entry-tokens.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { entryTokenPrep } from '../runner/entry-scale.mjs';
import { K6_STATE, loadScenario } from './k6-stub.mjs';

/** 진입 단계의 환경으로 토큰 시나리오를 끝까지 돌려 콘솔 파일과 k6 로그를 만든다 */
async function make(reply) {
  const [RATE, WARM_S, MAIN_S] = [2, 1, 3];
  const m = await loadScenario('v1-entry-tokens.js', { env: { EVENT_ID: 'e', RATE: String(RATE), WARM_S: String(WARM_S), MAIN_S: String(MAIN_S), RUN_TAG: 'entrytok' }, files: { '/work/users.json': '["v1"]' } });
  K6_STATE.request = reply;
  for (let i = 0; i < 100; i += 1) {
    K6_STATE.exec.scenario.iterationInTest = i;
    m.tokens();
  }
  // run.mjs prepareEntryTokens와 같은 셈: 도착률 × (예열 + 본구간 + 여유 7초) + 2
  return { text: `${K6_STATE.logs.join('\n')}\n`, log: `경고 한 줄\n${m.handleSummary({ metrics: K6_STATE.metrics() }).stdout}`, need: RATE * (WARM_S + MAIN_S + 7) + 2, elapsedMs: 1500 };
}
const ok = () => ({ status: 201, body: '{"preverifyToken":"t"}' });

test('MSR-020 진입 토큰 시나리오가 낸 글을 실행 도구가 읽고 필요한 수를 확인한다', async () => {
  const o = await make(ok);
  assert.equal(o.need, 24);
  assert.deepEqual(entryTokenPrep(o), { requested: 24, made: 24, failed: 0, dropped: 0, need: 24, elapsed_ms: 1500 });
});

test('MSR-020 하나라도 모자라거나 파일이 요약과 다르거나 요약이 없으면 시작하지 않는다', async () => {
  let n = 0;
  const short = await make(() => ((n += 1) === 5 ? { status: 503, body: '{}' } : ok()));
  assert.throws(() => entryTokenPrep(short), /23 < 24\(실패 1, 놓침 0\)/);
  const o = await make(ok);
  assert.throws(() => entryTokenPrep({ ...o, text: o.text.slice(0, -10) }), /파일 23, 요약 24/);
  assert.throws(() => entryTokenPrep({ ...o, log: 'k6 죽음' }), /요약을 읽지 못했다: k6 죽음/);
});

test('MSR-020 실행 도구가 파일과 요약을 함께 세고 나오지 않는 줄을 기다리지 않는다', () => {
  const run = readFileSync(new URL('../run.mjs', import.meta.url), 'utf8');
  const body = run.slice(run.indexOf('async function prepareEntryTokens'), run.indexOf('/** 단계 하나의 결과'));
  assert.ok(body.includes('entryTokenPrep('));
  assert.ok(!body.includes("'prep'"));
});
