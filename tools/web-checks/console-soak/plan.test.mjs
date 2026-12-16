// FE-T27 ① 실행 계획 시험. 길이·횟수·간격은 docs/frontend.md §5.17 FE-T27 행과 'FE-T27 재는 법'에서 읽어 견준다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TARGETS, buildPlan } from './plan.mjs';
import { invalidReasons } from './judge.mjs';
import { goodRecord, loadCanon } from './soak.test.fixtures.mjs';

const canon = loadCanon();
const SEC = 1_000;
const MIN = 60 * SEC;
const PLANS = [
  ['console', 'full'],
  ['console', 'smoke'],
  ['partner', 'full'],
  ['partner', 'smoke'],
];

/** 조작·숨김·경보 몰림이 차지하는 구간(시작 차례) */
const busyWindows = (plan) =>
  [
    ...(plan.burst ? [{ what: '경보 몰림', startMs: plan.burst.startMs, endMs: plan.burst.endMs }] : []),
    ...plan.cycles.map((c) => ({ what: '조작', startMs: c.atMs, endMs: c.atMs + c.durationMs })),
    ...plan.hides.map((h) => ({ what: '숨김', startMs: h.atMs, endMs: h.atMs + h.durationMs })),
  ].sort((a, b) => a.startMs - b.startMs);

/** 이웃한 값의 차이 */
const gapsOf = (xs) => xs.slice(1).map((x, i) => x - xs[i]);

const ascending = (xs) => xs.every((x, i) => Number.isFinite(x) && x >= 0 && (i === 0 || x > xs[i - 1]));

test('FE-T27 ①-1 관제 정식 계획은 길이·처음 빼는 시간·조작 횟수·경보 몰림이 정본과 같다', () => {
  const plan = buildPlan({ target: 'console', mode: 'full' });
  assert.equal(plan.target, 'console');
  assert.equal(plan.mode, 'full');
  assert.equal(plan.durationMs, canon.consoleMs);
  assert.equal(plan.warmupMs, canon.warmupMs);
  assert.equal(plan.cycles.length, canon.consoleCycles);
  assert.deepEqual(plan.burst, {
    startMs: canon.burstStartMs,
    endMs: canon.burstStartMs + canon.burstMs,
    perSecond: canon.burstPerSecond,
  });
  assert.deepEqual(plan.hides.map((h) => h.durationMs), Array(canon.consoleCycles).fill(40 * SEC));
});

test('FE-T27 ①-2 파트너 정식 계획은 길이·숨김 횟수가 정본과 같고 조작과 경보 몰림이 없다', () => {
  const plan = buildPlan({ target: 'partner', mode: 'full' });
  assert.equal(plan.target, 'partner');
  assert.equal(plan.mode, 'full');
  assert.equal(plan.durationMs, canon.partnerMs);
  assert.equal(plan.warmupMs, canon.warmupMs);
  assert.deepEqual(plan.cycles, []);
  assert.equal(plan.burst, null);
  assert.deepEqual(plan.hides.map((h) => h.durationMs), Array(canon.partnerHides).fill(2 * MIN));
});

test('FE-T27 ①-3 정식 계획은 처음부터 끝까지 정본 간격으로 재고, 처음 빼는 시간이 끝나는 때에도 잰다', () => {
  for (const target of ['console', 'partner']) {
    const plan = buildPlan({ target, mode: 'full' });
    const s = plan.sampleMs;
    assert.ok(s.length > 1, target);
    assert.deepEqual([...new Set(gapsOf(s))], [canon.sampleEveryMs], `${target} 표본 간격`);
    assert.ok(s[0] >= 0 && s[0] <= canon.sampleEveryMs, `${target} 첫 표본 ${s[0]}`);
    assert.ok(s.at(-1) <= plan.durationMs && s.at(-1) >= plan.durationMs - canon.sampleEveryMs, `${target} 마지막 표본 ${s.at(-1)}`);
    assert.ok(s.includes(canon.warmupMs), `${target} 기준이 되는 첫 표본`);
  }
});

test('FE-T27 ①-4 시각은 오름차순이고 조작·숨김·경보 몰림이 서로 겹치지 않으며 실행 시간 안에 끝난다', () => {
  for (const [target, mode] of PLANS) {
    const name = `${target} ${mode}`;
    const plan = buildPlan({ target, mode });
    assert.ok(ascending(plan.sampleMs), `${name} 표본`);
    assert.ok(ascending(plan.cycles.map((c) => c.atMs)), `${name} 조작`);
    assert.ok(ascending(plan.hides.map((h) => h.atMs)), `${name} 숨김`);
    const windows = busyWindows(plan);
    assert.ok(windows.length >= 2, `${name} 할 일이 있다`);
    for (const [i, w] of windows.entries()) {
      assert.ok(w.endMs > w.startMs, `${name} ${w.what} ${w.startMs}의 길이`);
      assert.ok(w.endMs <= plan.durationMs, `${name} ${w.what} ${w.startMs}이 끝난 뒤까지 이어진다`);
      if (i > 0) assert.ok(w.startMs >= windows[i - 1].endMs, `${name} ${windows[i - 1].what}와 ${w.what}이 ${w.startMs}에서 겹친다`);
    }
  }
});

test('FE-T27 ①-5 조작 한 바퀴는 여섯 번 옮기는 사이 12초씩을 담고, 숨김은 바퀴마다 하나다', () => {
  for (const mode of ['full', 'smoke']) {
    const plan = buildPlan({ target: 'console', mode });
    // T=0 탭 → 판매 중 탭 → 다른 회차 → 첫 회차 → 명령 화면 → 대시보드. 떠난 위젯의 유예 10초보다 길게 둔다
    for (const c of plan.cycles) assert.ok(c.durationMs >= 5 * 12 * SEC, `${mode} 조작 ${c.atMs}의 길이 ${c.durationMs}`);
    assert.equal(plan.hides.length, plan.cycles.length, mode);
    for (const [i, c] of plan.cycles.entries()) {
      const next = plan.cycles[i + 1]?.atMs ?? plan.durationMs;
      assert.equal(plan.hides.filter((h) => h.atMs >= c.atMs && h.atMs < next).length, 1, `${mode} ${i + 1}바퀴의 숨김`);
    }
  }
});

test('FE-T27 ①-6 표본은 조작하는 동안과 끝난 뒤 정본이 정한 시간, 그리고 숨긴 동안에 들지 않는다', () => {
  for (const [target, mode] of PLANS) {
    const plan = buildPlan({ target, mode });
    for (const at of plan.sampleMs) {
      const nearCycle = plan.cycles.filter((c) => at >= c.atMs && at < c.atMs + c.durationMs + canon.settleMs);
      assert.deepEqual(nearCycle, [], `${target} ${mode} 표본 ${at}`);
      const hidden = plan.hides.filter((h) => at >= h.atMs && at < h.atMs + h.durationMs);
      assert.deepEqual(hidden, [], `${target} ${mode} 표본 ${at}`);
    }
  }
});

test('FE-T27 ①-7 연기 확인은 관제 6분·파트너 5분이고 조작 2바퀴·숨김 2번이며 처음을 뺀 표본이 남는다', () => {
  const ops = buildPlan({ target: 'console', mode: 'smoke' });
  assert.equal(ops.mode, 'smoke');
  assert.equal(ops.durationMs, 6 * MIN);
  assert.equal(ops.cycles.length, 2);
  assert.deepEqual(ops.hides.map((h) => h.durationMs), [40 * SEC, 40 * SEC]);
  assert.equal(ops.burst.perSecond, canon.burstPerSecond);

  const partner = buildPlan({ target: 'partner', mode: 'smoke' });
  assert.equal(partner.mode, 'smoke');
  assert.equal(partner.durationMs, 5 * MIN);
  assert.deepEqual(partner.cycles, []);
  assert.equal(partner.burst, null);
  assert.deepEqual(partner.hides.map((h) => h.durationMs), [20 * SEC, 20 * SEC]);

  for (const plan of [ops, partner]) {
    assert.ok(plan.warmupMs >= 0 && plan.warmupMs < plan.durationMs, `${plan.target} 처음 빼는 시간`);
    assert.ok(plan.sampleMs.at(-1) <= plan.durationMs, `${plan.target} 마지막 표본`);
    // 힙 기울기는 표본 둘, DOM의 네 묶음은 표본 넷이 있어야 값이 나온다
    assert.ok(plan.sampleMs.filter((at) => at >= plan.warmupMs).length >= 4, `${plan.target} 값을 낼 표본`);
  }
});

test('FE-T27 ①-8 모르는 대상·방식은 던지고, 정식 값은 바꿀 수 없다', () => {
  for (const bad of [
    { target: 'fan', mode: 'full' },
    { target: 'console', mode: 'quick' },
    { target: 'console' },
    { mode: 'full' },
    { target: 'toString', mode: 'full' },
    { target: 'console', mode: 'constructor' },
  ]) {
    assert.throws(() => buildPlan(bad), Error, JSON.stringify(bad));
  }
  assert.deepEqual(Object.keys(TARGETS).sort(), ['console', 'partner']);
  assert.ok(Object.isFrozen(TARGETS));
  assert.ok(Object.isFrozen(TARGETS.console));
  assert.ok(Object.isFrozen(TARGETS.partner));
});

test('FE-T27 ①-9 길이를 줄여 달라는 값을 함께 넘겨도 정식 길이 그대로다', () => {
  const plan = buildPlan({ target: 'console', mode: 'full', durationMs: 1_000, warmupMs: 0 });
  assert.equal(plan.durationMs, canon.consoleMs);
  assert.equal(plan.warmupMs, canon.warmupMs);
});

test('FE-T27 ①-10 파트너 연기 확인은 값이 바뀌는 주기(1분)보다 자주 재지 않아, 언제 시작해도 화면 값 멈춤이 아니다', () => {
  const plan = buildPlan({ target: 'partner', mode: 'smoke' });
  assert.ok(Math.min(...gapsOf(plan.sampleMs)) >= MIN, `표본 ${plan.sampleMs}`);
  // 판매 값은 매분 0초에 바뀌고 화면은 0~5초 늦게 받는다. 시작 초와 늦음을 모두 넣어 본다
  for (let startSec = 0; startSec < 60; startSec += 1) {
    for (const lateSec of [0, 5]) {
      const record = goodRecord('partner', 'smoke');
      const samples = record.samples.map((s) => ({ ...s, text: `판매 ${1_000 + Math.floor((s.atMs / SEC + startSec - lateSec) / 60)}` }));
      assert.deepEqual(invalidReasons({ ...record, samples }), [], `${startSec}초에 시작, ${lateSec}초 늦음`);
    }
  }
});

test('FE-T27 ①-11 정식 계획의 조작과 숨김은 처음 30분 뒤부터 끝까지 고르게 퍼진다', () => {
  for (const [target, starts] of [
    ['console', (plan) => plan.cycles.map((c) => c.atMs)],
    ['partner', (plan) => plan.hides.map((h) => h.atMs)],
  ]) {
    const plan = buildPlan({ target, mode: 'full' });
    const at = starts(plan);
    assert.ok(at[0] >= canon.warmupMs, `${target} 첫 시작 ${at[0]}`);
    const widest = ((plan.durationMs - canon.warmupMs) / at.length) * 1.5;
    // 앞에 몰려도 뒤에 몰려도 걸리게, 처음 30분이 끝난 때와 실행이 끝나는 때를 양 끝에 둔다
    const wide = gapsOf([canon.warmupMs, ...at, plan.durationMs]).filter((gap) => gap > widest);
    assert.deepEqual(wide, [], `${target} 간격은 ${widest}ms 안이다`);
  }
});
