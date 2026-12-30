// 명령 4·5 효과 줄의 글(C-T33, ADR-0678 결정 2). 언제 보이는지와, 받은 값을 어떻게 적는지를 본다. 경고 기준은 서버가 정한다.
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';

register('../../dashboard/ui/board.test.resolve.mjs', import.meta.url);
const load = () => import('./command-effects.ts');
const AT = '2026-12-31T11:00:00.000Z';
const AT_MS = Date.parse(AT);
const MIN = 60_000;

test('C-T33 효과는 걸린 명령 4·5를 10분까지만 지켜본다', async () => {
  const { isWatchingEffect } = await load();
  const block = { type: 'BLOCK_ASN_IP', state: 'ACKED', ackedAt: AT };
  assert.equal(isWatchingEffect(block, AT_MS + 10 * MIN), true);
  assert.equal(isWatchingEffect(block, AT_MS + 10 * MIN + 1), false);
  assert.equal(isWatchingEffect({ ...block, state: 'REVERTED' }, AT_MS + MIN), false);
  assert.equal(isWatchingEffect({ ...block, type: 'KILL_SWITCH' }, AT_MS + MIN), false);
  assert.equal(isWatchingEffect({ ...block, ackedAt: null }, AT_MS + MIN), false);
  assert.equal(isWatchingEffect(null, AT_MS), false);
});

test('C-T33 앞뒤 값을 나란히 적고, 아직 셀 것이 없는 비율은 0%로 적지 않는다', async () => {
  const { effectLines } = await load();
  assert.deepEqual(effectLines({ before: { blockedRatio: 0.012, passRate: 0.94, objections: 0 }, after: { blockedRatio: 0.038, passRate: null, objections: 1 } }), [
    { label: '추가 검증으로 보낸 비율', before: '1.2%', after: '3.8%' },
    { label: '추가 검증 통과율', before: '94.0%', after: '아직 없음' },
    { label: '이의 제기', before: '0건', after: '1건' },
  ]);
});
