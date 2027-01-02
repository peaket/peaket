// 판매 승인 요청 화면의 휠체어석 요약(FR-023, d5 §6.3). 기준은 전체의 1%를 올림한 수이고 20석에서 멈춘다.
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { test } from 'node:test';

register('../../../shared/lib/test-ts-resolve.mjs', import.meta.url);
const { isShort, wheelchairOf, wheelchairText } = await import('./wheelchair.ts');

/** 한 열에 좌석을 늘어놓는다. wheels는 휠체어석의 차례 */
const layoutOf = (count, wheels = []) => ({ sections: [{ sectionId: 's', name: 'A', shape: { points: [] }, seats: Array.from({ length: count }, (_, i) => ({ seatId: `${i}`, row: '1', number: i + 1, x: i, y: 0, wheelchair: wheels.includes(i) })) }] });

test('FR-023-summary ② 수와 기준, 위치를 확인할 석 수를 적고 기준보다 적은지 가린다', () => {
  const enough = wheelchairOf(layoutOf(150, [0, 1]));
  assert.equal(wheelchairText(enough), '휠체어석 2석 · 기준 2석 이상 · 위치 확인 0석');
  assert.equal(isShort(enough), false);
  const middle = wheelchairOf(layoutOf(150, [70]));
  assert.equal(wheelchairText(middle), '휠체어석 1석 · 기준 2석 이상 · 위치 확인 1석');
  assert.equal(isShort(middle), true);
  assert.equal(wheelchairText(wheelchairOf(layoutOf(5000))), '휠체어석 0석 · 기준 20석 이상 · 위치 확인 0석');
});

test('FR-023-summary ③ 좌석맵이 없거나 좌석이 없으면 세지 않는다', () => {
  assert.equal(wheelchairOf(null), null);
  assert.equal(wheelchairOf(layoutOf(0)), null);
});
