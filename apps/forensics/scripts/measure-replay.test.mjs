// F-04-9 2차 재구성 측정 도구 시험. 정본: docs/features/forensic-replay.md §3.4·§5.1·§8 FX-T3, 계획 docs/review/plans/F-04-9.md §17.3·§17.4.
// 측정 도구는 잰 곳이 0이거나 불일치가 있으면 '통과'로 새지 않아야 한다(docs/architecture.md §8.6 4 '자주 놓친 결함').
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { judgeReconstruction, measureReconstruction } from './measure-replay.mjs';
import { Xoshiro128 } from '../src/features/scenario/model/prng.ts';
import { reconstructAt } from '../src/entities/replay/model/checkpoint.ts';

/** 1~n ms 표본(모두 일치)을 고정 시드로 섞는다. p95가 입력 차례에 기대지 않는지 본다 */
function shuffledSamples(n, seed) {
  const samples = Array.from({ length: n }, (_, i) => ({ ms: i + 1, equal: true }));
  const rng = new Xoshiro128(seed);
  for (let i = samples.length - 1; i > 0; i -= 1) {
    const j = rng.nextInt(i + 1);
    [samples[i], samples[j]] = [samples[j], samples[i]];
  }
  return samples;
}

/** 판정 결과에서 정한 칸만 본다(reason은 실패일 때만 있다) */
const verdict = (r) => ({ ok: r.ok, reason: r.reason, points: r.points, mismatches: r.mismatches, p95Ms: r.p95Ms, maxMs: r.maxMs });

test('FX-T3 ⑧ 재구성 측정은 잰 곳이 0이거나 불일치가 하나라도 있으면 실패이고 p95는 가장 가까운 순위로 고른다', async () => {
  // 가장 가까운 순위: ceil(0.95 × n)번째. 100곳이면 95번째, 20곳이면 19번째, 1곳이면 그 값
  assert.deepEqual(verdict(judgeReconstruction(shuffledSamples(100, 'p95-100'))), { ok: true, reason: undefined, points: 100, mismatches: 0, p95Ms: 95, maxMs: 100 });
  assert.deepEqual(verdict(judgeReconstruction(shuffledSamples(20, 'p95-20'))), { ok: true, reason: undefined, points: 20, mismatches: 0, p95Ms: 19, maxMs: 20 });
  assert.deepEqual(verdict(judgeReconstruction([{ ms: 7, equal: true }])), { ok: true, reason: undefined, points: 1, mismatches: 0, p95Ms: 7, maxMs: 7 });

  // 빈 표본은 통과가 아니다
  const empty = judgeReconstruction([]);
  assert.equal(empty.ok, false);
  assert.equal(empty.reason, 'empty');
  assert.equal(empty.points, 0);

  // 불일치 하나(맨 끝에 둬도)면 실패이고 그 수를 센다
  const oneMismatch = shuffledSamples(100, 'p95-mismatch');
  oneMismatch[99] = { ...oneMismatch[99], equal: false };
  const mismatch = judgeReconstruction(oneMismatch);
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.reason, 'mismatch');
  assert.equal(mismatch.mismatches, 1);
  assert.equal(mismatch.points, 100);
  assert.equal(mismatch.p95Ms, 95);
  assert.equal(mismatch.maxMs, 100);

  // 가짜 시계(부를 때마다 1ms)로 작은 프리셋을 잰다: 요청한 곳 수만큼 재고 모두 일치한다
  let tick = 0;
  const now = () => {
    tick += 1;
    return tick;
  };
  const measured = await measureReconstruction({ preset: 'sports', seed: 'fx-t3-measure', points: 7, now });
  assert.equal(measured.ok, true, `측정 실패: ${measured.reason}`);
  assert.equal(measured.points, 7);
  assert.equal(measured.mismatches, 0);
  // 정본 §5.1 스포츠 플레이오프 오픈 3만 석, §3.4 간격 = max(1, 올림(1,800초 × 3만 ÷ 32MB)) = 2초 → 900개 × 3만 바이트
  assert.equal(measured.seats, 30_000);
  assert.equal(measured.intervalMs, 2_000);
  assert.equal(measured.checkpointCount, 900);
  assert.equal(measured.checkpointBytes, 27_000_000);
  assert.ok(measured.events > 0, '사건이 없다');
  // 시계는 생성 앞뒤와 곳마다 재구성 바로 앞뒤에 한 번씩만 부른다(계획 §17.3, TR2-04): 부를 때마다 1ms인 시계면 곳마다 1ms
  assert.equal(measured.p95Ms, 1);
  assert.equal(measured.maxMs, 1);
  // 생성 시간도 생성 앞뒤 한 번씩 부른 주입 시계로 잰다
  assert.equal(measured.generateMs, 1);
  for (const key of ['heapUsedBytes', 'arrayBuffersBytes']) {
    assert.ok(Number.isSafeInteger(measured[key]) && measured[key] > 0, `${key}가 양의 정수가 아니다: ${measured[key]}`);
  }

  // 재구성 결과를 실제로 생성기 정답과 견준다(TR2-03): 한 좌석을 틀리게 돌려주는 재구성을 넣으면 곳마다 불일치다
  let calls = 0;
  const wrongSeat = (checkpoints, columns, tMs) => {
    calls += 1;
    const state = reconstructAt(checkpoints, columns, tMs);
    state[12_345] = (state[12_345] + 1) % 4;
    return state;
  };
  const broken = await measureReconstruction({ preset: 'sports', seed: 'fx-t3-measure', points: 5, now, reconstruct: wrongSeat });
  assert.equal(calls, 5, '주입한 재구성을 곳마다 한 번 부르지 않았다');
  assert.equal(broken.ok, false);
  assert.equal(broken.reason, 'mismatch');
  assert.equal(broken.points, 5);
  assert.equal(broken.mismatches, 5);
  // 진짜 재구성을 그대로 주입하면 다시 모두 일치한다(위 실패가 주입 길 자체 때문이 아님)
  const passthrough = await measureReconstruction({ preset: 'sports', seed: 'fx-t3-measure', points: 3, now, reconstruct: reconstructAt });
  assert.equal(passthrough.ok, true, `측정 실패: ${passthrough.reason}`);
  assert.equal(passthrough.mismatches, 0);

  // 0곳을 재라고 하면 통과로 새지 않는다
  const none = await measureReconstruction({ preset: 'sports', seed: 'fx-t3-measure', points: 0, now });
  assert.equal(none.ok, false);
  assert.equal(none.reason, 'empty');
  assert.equal(none.points, 0);
});
