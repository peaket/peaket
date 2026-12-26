// F-04-9 좌석 상태 재구성 측정 도구. 정본: docs/features/forensic-replay.md §3.4·§5.1·§8 FX-T3, 계획 docs/review/plans/F-04-9.md §17.3.
// 프리셋 시나리오를 만들고 체크포인트를 쌓은 뒤, 고정 시드로 고른 시각마다 '체크포인트 + 이후 사건' 재구성을 생성기 정답과 견주고 걸린 시간을 잰다.
// 이 값은 Node에서 잰 '실측(PC)' 참고값이고 §7.1 판정(기준 기기·Worker, FX-T5)이 아니다.
// 잰 곳이 0이거나 불일치가 하나라도 있으면 실패다(빈 결과가 통과로 새지 않게, docs/architecture.md §8.6 4 '자주 놓친 결함').
// 명령: node apps/forensics/scripts/measure-replay.mjs [--preset concert] [--seed <s>] [--points 100] → JSON 한 줄, 실패면 끝 코드 1
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';
import { PRESETS, defaultParams, generateScenario, seatStateAt } from '../src/features/scenario/model/scenario.ts';
import { buildCheckpoints, reconstructAt } from '../src/entities/replay/model/checkpoint.ts';
import { DEFAULT_SEED, Xoshiro128 } from '../src/features/scenario/model/prng.ts';

/**
 * 재구성 표본을 판정한다. p95는 가장 가까운 순위(ceil(0.95 × n)번째)다.
 * @param {{ ms: number, equal: boolean }[]} samples
 * @returns {{ ok: boolean, reason?: 'empty' | 'mismatch', points: number, mismatches: number, p95Ms: number | null, maxMs: number | null }}
 */
export function judgeReconstruction(samples) {
  const points = samples.length;
  if (points === 0) return { ok: false, reason: 'empty', points: 0, mismatches: 0, p95Ms: null, maxMs: null };
  let mismatches = 0;
  for (const sample of samples) if (sample.equal !== true) mismatches += 1;
  const sorted = samples.map((sample) => sample.ms).sort((a, b) => a - b);
  // 95 × n은 정확한 정수라 나눗셈 한 번의 올림이 소수 오차 없이 순위를 낸다
  const rank = Math.ceil((95 * points) / 100);
  const verdict = { points, mismatches, p95Ms: sorted[rank - 1], maxMs: sorted[points - 1] };
  return mismatches > 0 ? { ok: false, reason: 'mismatch', ...verdict } : { ok: true, ...verdict };
}

function sameBytes(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * 프리셋 하나를 만들어 재구성 시간과 일치를 잰다.
 * 시계(now)는 생성 앞뒤와 곳마다 재구성 바로 앞뒤에만 부른다(곳마다 ms = 뒤 − 앞).
 * 재구성(reconstruct)은 곳마다 한 번 부르고 그 결과를 생성기 정답(seatStateAt)과 견준 값이 equal이다.
 * @param {{ preset?: 'concert' | 'sports' | 'mimic', seed?: string, points?: number, now?: () => number,
 *   reconstruct?: (checkpoints: import('../src/entities/replay/model/checkpoint.ts').Checkpoints, columns: import('../src/entities/replay/model/events.ts').EventColumns, tMs: number) => Uint8Array }} [options]
 */
export function measureReconstruction({
  preset = 'concert',
  seed = DEFAULT_SEED,
  points = 100,
  now = () => performance.now(),
  reconstruct = reconstructAt,
} = {}) {
  if (!Object.hasOwn(PRESETS, preset)) throw new RangeError(`모르는 프리셋: ${preset}`);
  if (!Number.isSafeInteger(points) || points < 0) throw new RangeError(`잴 곳 수는 0 이상 정수다: ${points}`);

  const params = defaultParams(preset, seed);
  const generateStart = now();
  const scenario = generateScenario(params);
  const generateMs = now() - generateStart;
  const { columns, truth } = scenario;
  const checkpoints = buildCheckpoints(columns, { seatCount: params.seats, windowMs: params.windowMs });

  // 재는 시각: 시드에서 이어 받은 고정 시드로 창 [0, 끝] 안에서 고른다(같은 인자면 같은 시각)
  const rng = new Xoshiro128(`${params.seed}:measure-points`);
  const samples = [];
  for (let n = 0; n < points; n += 1) {
    const tMs = rng.nextInt(params.windowMs + 1);
    const before = now();
    const state = reconstruct(checkpoints, columns, tMs);
    const after = now();
    samples.push({ ms: after - before, equal: sameBytes(state, seatStateAt(truth, tMs)) });
  }

  // 시나리오·체크포인트가 살아 있는 동안의 힙(참고값). Worker 힙(§7.1)과 다르다
  const memory = process.memoryUsage();
  return {
    ...judgeReconstruction(samples),
    preset,
    seed: params.seed,
    seats: params.seats,
    events: columns.t_ms.length,
    intervalMs: checkpoints.intervalMs,
    checkpointCount: checkpoints.times.length,
    checkpointBytes: checkpoints.data.byteLength,
    generateMs,
    heapUsedBytes: memory.heapUsed,
    arrayBuffersBytes: memory.arrayBuffers,
    rssBytes: memory.rss,
  };
}

const ARG_NAMES = new Set(['--preset', '--seed', '--points']);

function parseArgs(argv) {
  const values = {};
  for (let i = 0; i < argv.length; i += 2) {
    const name = argv[i];
    const value = argv[i + 1];
    if (!ARG_NAMES.has(name)) throw new RangeError(`모르는 인자: ${name}`);
    if (value === undefined || value.startsWith('--')) throw new RangeError(`${name}에 값이 없다`);
    values[name.slice(2)] = value;
  }
  const options = {};
  if (values.preset !== undefined) options.preset = values.preset;
  if (values.seed !== undefined) options.seed = values.seed;
  if (values.points !== undefined) options.points = Number(values.points);
  return options;
}

const isCli = process.argv[1] ? import.meta.url === pathToFileURL(process.argv[1]).href : false;
if (isCli) {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`오류: ${err.message}\n`);
    process.exit(2);
  }
  const result = measureReconstruction(options);
  process.stdout.write(`${JSON.stringify({ ...result, node: process.version, platform: process.platform, arch: process.arch })}\n`);
  if (!result.ok) process.exitCode = 1;
}
