// 조사 갈래 시험 시드의 모형 시험. 정본: docs/features/forensic-replay.md §5.5·§8 FX-T1.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { generateScenario } from './scenario.mjs';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const FILES = ['prng.mjs', 'cdf.mjs', 'scenario.mjs'];
const PARAMS = { seed: 'seed-a', seats: 1_200, queueSize: 3_000, windowMs: 120_000, botRatio: 0.3 };

test('FX-T1 ① 같은 시드와 크기면 사건 목록이 같고, 하나라도 다르면 다르다', () => {
  const text = (over) => JSON.stringify(generateScenario({ ...PARAMS, ...over }));
  const base = text();
  assert.equal(text(), base);
  for (const over of [{ seed: 'seed-b' }, { seats: 1_300 }, { queueSize: 3_001 }, { windowMs: 130_000 }, { botRatio: 0.2 }]) {
    assert.notEqual(text(over), base, JSON.stringify(over));
  }
});

test('FX-T1 ② 사건은 시각 차례이고, 좌석 하나는 한 번만 팔리며 앞 단계 없이 뒤 단계가 나오지 않는다', () => {
  const events = generateScenario(PARAMS);
  const kinds = new Set(events.map((e) => e.kind));
  assert.deepEqual(kinds, new Set(['QUEUE_ENTER', 'ADMIT', 'HOLD_TRY', 'HOLD_END', 'PAY_TRY', 'SALE']));
  const entered = new Set();
  const admitted = new Set();
  const sold = new Set();
  let previous = Number.NEGATIVE_INFINITY;
  for (const e of events) {
    assert.ok(e.tMs >= previous && e.tMs <= PARAMS.windowMs);
    previous = e.tMs;
    if (e.kind === 'QUEUE_ENTER') entered.add(e.session);
    if (e.kind === 'ADMIT') {
      assert.ok(entered.has(e.session));
      admitted.add(e.session);
    }
    if (e.kind === 'HOLD_TRY') assert.ok(admitted.has(e.session));
    if (e.kind === 'SALE') {
      assert.ok(!sold.has(e.seat), `좌석 ${e.seat}이 두 번 팔렸다`);
      sold.add(e.seat);
    }
  }
});

test('FX-T1 ③ 범위 밖 크기와 이상한 시드는 거절한다', () => {
  for (const over of [{ seed: '한글' }, { seats: 999 }, { queueSize: 0 }, { windowMs: 1 }, { botRatio: 0.7 }, { seats: 1_000.5 }]) {
    assert.throws(() => generateScenario({ ...PARAMS, ...over }), /매개변수가 틀렸다/, JSON.stringify(over));
  }
});

test('FX-T1 ④ 생성기 코드에 금지 함수가 없고, 린트가 그것을 막는다', () => {
  for (const file of FILES) {
    const code = readFileSync(new URL(file, import.meta.url), 'utf8');
    assert.doesNotMatch(code, /\bMath\.(?:log|exp|pow|sin|cos|tan|random)\s*\(|Date\.now|new Date\b/, file);
    const eslint = join(ROOT, 'node_modules', 'eslint', 'bin', 'eslint.js');
    const config = JSON.parse(execFileSync(process.execPath, [eslint, '--print-config', join(ROOT, 'tools/local/inv-seed', file)], { cwd: ROOT, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }));
    const banned = config.rules['no-restricted-properties'].slice(1).map((r) => `${r.object}.${r.property}`);
    for (const name of ['Math.log', 'Math.exp', 'Math.pow', 'Math.sin', 'Math.random', 'Date.now']) assert.ok(banned.includes(name), `${file}: ${name}`);
    assert.match(JSON.stringify(config.rules['no-restricted-syntax']), /Date/, file);
  }
});
