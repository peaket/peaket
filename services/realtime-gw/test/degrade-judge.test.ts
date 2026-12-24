// 파드 Degraded 판정기의 이어짐 셈(ADR-0298 결정 2). 허브 시험이 가리지 못하는 두 번째 전환을 본다.
import { expect, test } from 'vitest';
import { createDegradeJudge, type DegradedChange } from '../src/modules/stream/application/degrade.js';

const WINDOW = 10_000;

test('S-T14 ② 되돌아온 뒤 다시 Degraded가 되면 괜찮은 창 30개를 처음부터 다시 센다(앞 전환의 이어짐을 물려받지 않는다)', () => {
  const judge = createDegradeJudge(0);
  let window = 0;
  /** 창 n개를 돈다. lag가 있으면 창마다 표본 하나(그 늦음)를 넣는다 */
  const run = (n: number, lag: number): DegradedChange[] => {
    const out: DegradedChange[] = [];
    for (let i = 0; i < n; i++) {
      out.push(...judge.tick(window * WINDOW + 1));
      judge.record(lag);
      window += 1;
    }
    return out;
  };
  const degradedAfter = (lag: number, limit: number): number => {
    const before = judge.degraded;
    let n = 0;
    while (judge.degraded === before && n < limit) {
      run(1, lag);
      n += 1;
    }
    return n;
  };
  // 바뀐 박자의 창에는 앞 상태의 표본이 들어 있어, 세는 수가 필요한 창 수(18·30)보다 하나 많다
  expect(degradedAfter(51, 100)).toBe(19);
  expect(degradedAfter(0, 100)).toBe(31);
  expect(degradedAfter(51, 100)).toBe(19);
  expect(judge.degraded).toBe(true);
  expect(degradedAfter(0, 100)).toBe(31);
  expect(judge.degraded).toBe(false);
});
