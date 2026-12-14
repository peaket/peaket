// F-08-4-t1(MSR-040 T1) 슬라이스 시험: hybrid 10만 T=0의 drand 라운드 여유와 fifo 사전 검증 토큰 재시도.
//
// 정본: docs/features/queue-admission.md §3 '머클 루트 먼저 공시'·'받는 멈춤 이유', ADR-0231 결정 7·12,
//       ADR-0232 결정 5(루트가 라운드보다 늦으면 late_root로 멈춘다). 측정 사실:
//       docs/review/measurements/F-08-4-ordering.md §0·§5(100k 루트 3.9초, fifo 토큰 97,053/99,994).
// 계획: docs/review/plans/F-08-4-t1.md.
// 이 시험은 Docker·kind·k6를 쓰지 않는다. 구현 전 트리에서는 새 함수가 없어 두 시험이 실패한다.
// 실행(저장소 뿌리): node --test loadtest/test/f084-t1.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..');
const P = (...parts) => join(ROOT, ...parts);
const ordering = () => import('../runner/ordering.mjs');

/** 실제 quicknet 값과 다른 시험 값. 코드 상수를 그대로 쓰면 상수가 틀린 결함을 숨긴다 */
const DRAND = Object.freeze({ genesisMs: 1_000_000, periodMs: 10_000, minDelayMs: 3_000 });
const ROOT_GAP_MS = 7_000;

/** 제품 `drandRoundAfter`와 같은 식(시험 값으로 독립 계산) */
function roundAtMs(atMs) {
  const round = Math.ceil((atMs + DRAND.minDelayMs - DRAND.genesisMs) / DRAND.periodMs) + 1;
  return DRAND.genesisMs + (round - 1) * DRAND.periodMs;
}

test('MSR-040 ⑨ hybrid 10만 T=0는 drand 라운드에 5초 여유를 남긴다', async () => {
  const m = await ordering();
  assert.equal(typeof m.alignOrderingOpen, 'function', 'alignOrderingOpen이 없다');

  const align = (earliestMs) => m.alignOrderingOpen({ ...DRAND, minGapMs: ROOT_GAP_MS, earliestMs });

  for (const offset of [0, 1, 4_000, 7_001, 7_500, 10_000, 23_456]) {
    const earliest = DRAND.genesisMs + offset;
    const open = align(earliest);
    assert.ok(open >= earliest, `열린 시각이 가장 이른 시각보다 이르다: ${open} < ${earliest}`);
    assert.ok(open - earliest < DRAND.periodMs + DRAND.minDelayMs, `한 주기 안에서 고르지 않았다: +${open - earliest}ms`);
    assert.ok(roundAtMs(open) - open >= ROOT_GAP_MS, `라운드 여유가 ${ROOT_GAP_MS}ms보다 작다: ${roundAtMs(open) - open}ms`);
  }

  assert.equal(align(DRAND.genesisMs), DRAND.genesisMs, '경계 정각은 여유가 충분하면 그대로 둔다');
  assert.equal(align(DRAND.genesisMs + 1), DRAND.genesisMs + 1, '경계 직후는 여유가 최대라 그대로 둔다');
  assert.equal(
    align(DRAND.genesisMs + 4_000),
    DRAND.genesisMs + 7_001,
    '여유가 모자라면 다음 경계 뒤로 밀어 한 주기 가까이 남긴다',
  );

  assert.throws(
    () => m.alignOrderingOpen({ ...DRAND, minGapMs: DRAND.periodMs * 2, earliestMs: DRAND.genesisMs }),
    /여유|라운드/,
    '한 주기 안에서 만들 수 있는 최대 여유보다 크면 오류다',
  );

  const run = readFileSync(P('loadtest', 'run.mjs'), 'utf8');
  assert.match(run, /alignOrderingOpen\s*\(/, 'run.mjs가 alignOrderingOpen을 부르지 않는다');
  assert.match(run, /minGapMs/, 'run.mjs가 라운드 여유를 넘기지 않는다');
  assert.match(run, /ORDERING_ROOT_BUDGET_MS|5_000|5000/, 'run.mjs에 루트 공시 여유(5초)가 없다');
});

test('MSR-040 ⑩ fifo 사전 검증 토큰 부족분을 낮은 속도로 다시 만들어 10만을 채운다', async () => {
  const m = await ordering();
  assert.equal(typeof m.tokenPassPlan, 'function', 'tokenPassPlan이 없다');
  assert.equal(typeof m.tokenRows, 'function', 'tokenRows가 없다');
  assert.equal(typeof m.mergeTokenRows, 'function', 'mergeTokenRows가 없다');

  assert.deepEqual(
    m.tokenPassPlan({ need: 100_000, made: 0, start: 0, rate: 1_000, attempt: 0 }),
    { start: 0, total: 100_000, rate: 1_000 },
    '1회차는 요청 속도 그대로다',
  );
  assert.deepEqual(
    m.tokenPassPlan({ need: 100_000, made: 97_053, start: 0, rate: 1_000, attempt: 1 }),
    { start: 100_000, total: 2_947, rate: 500 },
    '2회차는 500/s로 낮추고 남은 수만 만들며 시작 번호가 겹치지 않는다',
  );
  assert.deepEqual(
    m.tokenPassPlan({ need: 100_000, made: 99_994, start: 0, rate: 500, attempt: 1 }),
    { start: 100_000, total: 6, rate: 6 },
    '남은 수가 속도보다 적으면 남은 수만큼만 요청한다',
  );
  assert.deepEqual(
    m.tokenPassPlan({ need: 10_000, made: 9_000, start: 100_000, rate: 2_000, attempt: 1 }),
    { start: 110_000, total: 1_000, rate: 500 },
    '로비 셀의 시작 번호도 회차마다 겹치지 않는다',
  );
  assert.equal(
    m.tokenPassPlan({ need: 100_000, made: 200, start: 0, rate: 200, attempt: 1 }).rate,
    200,
    '재시도 속도 상한은 요청 속도를 올리지 않는다',
  );
  assert.equal(
    m.tokenPassPlan({ need: 100_000, made: 100_000, start: 0, rate: 1_000, attempt: 2 }),
    null,
    '이미 채웠으면 더 만들지 않는다',
  );

  const text = [
    '{"i":2,"token":"b"}',
    '{"i":1,"token":"a"}',
    '{"i":2,"token":"duplicate"}',
    'not json',
    '{"i":3}',
    '{"i":4,"token":5}',
    '',
  ].join('\n');
  const rows = m.tokenRows(text);
  assert.deepEqual([...rows.keys()].sort((a, b) => a - b), [1, 2], '유효한 i만 남기고 같은 i는 첫 값이다');
  assert.equal(rows.get(2), 'b');

  let merged = m.mergeTokenRows(new Map(), text);
  merged = m.mergeTokenRows(merged, '{"i":2,"token":"later"}\n{"i":5,"token":"e"}\n');
  assert.deepEqual([...merged.keys()].sort((a, b) => a - b), [1, 2, 5], '회차를 합쳐도 사람 번호가 유일하다');
  assert.equal(merged.get(2), 'b', '이미 있는 사람 번호는 나중 값이 이기지 않는다');

  const run = readFileSync(P('loadtest', 'run.mjs'), 'utf8');
  // 회차를 나누고(tokenPassPlan) 합치는(mergeTokenRows) 반복문은 fillOrderingTokens가 맡는다. 실제로 채우는지는 f084-t1-fill.test.mjs가 본다(F-08-4-t1-2026-12-14)
  assert.match(run, /fillOrderingTokens\s*\(/, 'run.mjs가 fillOrderingTokens를 부르지 않는다');
  assert.match(run, /fillOrderingTokens\s*\([\s\S]*?runPass/, 'run.mjs가 회차를 돌리는 함수를 넘기지 않는다');
  assert.match(run, /TOKENS_TOTAL:\s*plan\.total/, 'run.mjs가 남은 수를 TOKENS_TOTAL로 넘기지 않는다');
  assert.match(run, /TOKENS_START:\s*plan\.start/, 'run.mjs가 겹치지 않는 시작 번호를 넘기지 않는다');
  assert.match(run, /TOKENS_RATE:\s*plan\.rate/, 'run.mjs가 회차 속도를 넘기지 않는다');
});
