// 회차의 단계별 정상 범위(docs/features/forensic-replay.md §3.4, FX-T25 ②).
import { describe, expect, test } from 'vitest';
import type { ClusterStep } from '../src/cluster.js';
import { stepBaselines } from '../src/step-baseline.js';

const SALE = 1_000_000;
const step = (journeyId: string, name: string, ts: number): ClusterStep => ({ accountId: '', journeyId, step: name, ts });

/** 여정 n개. 걸린 시간을 서로 다르게 두어 순위가 드러나게 한다 */
function journeys(n: number): ClusterStep[] {
  return Array.from({ length: n }, (_, i) => {
    const enter = SALE + ((i * 37) % n) * 10;
    const admit = enter + 1_000 + ((i * 53) % n) * 7;
    return [step(`j${i}`, 'QUEUE_ENTER', enter), step(`j${i}`, 'ADMIT', admit), step(`j${i}`, 'HOLD_TRY', admit + 5_000), step(`j${i}`, 'HOLD_TRY', admit + 300 + i)];
  }).flat();
}

/** 정의를 그대로 옮긴 기준 구현: 정렬해서 ceil(p/100 × n)번째를 센다 */
const nth = (values: number[], p: number) => [...values].sort((a, b) => a - b)[Math.ceil((p / 100) * values.length) - 1]!;

describe('단계별 정상 범위', () => {
  test('FX-T25 ② 백분위 셋이 여정 전부를 정렬해 센 기준 구현과 같고, 걸린 시간은 바로 앞 단계와의 차다', () => {
    const steps = journeys(250);
    const out = new Map(stepBaselines([...steps].reverse(), SALE).map((b) => [b.step, b]));
    const firstOf = (name: string) => new Map(steps.filter((s) => s.step === name).map((s) => [s.journeyId, Math.min(...steps.filter((x) => x.step === name && x.journeyId === s.journeyId).map((x) => x.ts))]));
    const [enter, admit, hold] = [firstOf('QUEUE_ENTER'), firstOf('ADMIT'), firstOf('HOLD_TRY')];
    const expected = {
      QUEUE_ENTER: [...enter.values()].map((t) => t - SALE),
      ADMIT: [...admit].map(([j, t]) => t - enter.get(j)!),
      HOLD_TRY: [...hold].map(([j, t]) => t - admit.get(j)!),
    };
    for (const [name, took] of Object.entries(expected)) {
      expect(out.get(name as 'ADMIT'), name).toEqual({ step: name, journeyCount: 250, p1Ms: nth(took, 1), p50Ms: nth(took, 50), p99Ms: nth(took, 99) });
    }
  });

  test('FX-T25 ② 여정이 100개 미만인 단계는 값이 없고, 앞 단계가 없는 여정은 세지 않는다', () => {
    const steps = [...journeys(100), ...Array.from({ length: 50 }, (_, i) => step(`x${i}`, 'SALE', SALE + i))];
    const out = stepBaselines(steps, SALE);
    expect(out.map((b) => [b.step, b.journeyCount, b.p1Ms === null])).toEqual([
      ['QUEUE_ENTER', 100, false],
      ['ADMIT', 100, false],
      ['HOLD_TRY', 100, false],
      ['PAY_TRY', 0, true],
      ['SALE', 0, true],
    ]);
    expect(stepBaselines(journeys(99), SALE)[0]).toMatchObject({ journeyCount: 99, p1Ms: null, p50Ms: null, p99Ms: null });
  });
});
