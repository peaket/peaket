// 닫힘 지표의 라벨 값이 정한 집합을 넘지 않는지(docs/observability.md §8, seat-hold §7 '지표와 로그').
import { expect, test } from 'vitest';
import { closeCodeLabel } from '../src/start.js';

test('S-T42 ⑱ 서버가 보내는 닫힘 코드와 표준 코드는 그대로, 상대가 고른 그 밖의 코드는 모두 other 하나다', () => {
  for (const code of [1000, 1001, 1005, 1006, 1012, 1013, 4401, 4403, 4429]) expect(closeCodeLabel(code)).toBe(String(code));
  const labels = new Set<string>();
  for (let code = 3000; code < 5000; code++) labels.add(closeCodeLabel(code));
  expect([...labels].sort()).toEqual(['4401', '4403', '4429', 'other']);
});
