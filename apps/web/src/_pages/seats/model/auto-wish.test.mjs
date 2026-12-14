// 좌석 화면에서 고르는 희망 조건(docs/design/d5-screen-blueprint.md §5.10 ⑦, ADR-0212 결정 1, 계획 docs/review/plans/FIX-demo-findings-2026-12-14.md §2 D3·§4 T5).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaultWish, validWish } from './auto-wish.ts';

const TIERS = [{ tierId: 'R' }, { tierId: 'S' }, { tierId: 'A' }];
const LIMIT = 4;
const wish = (over = {}) => ({ firstTierId: 'S', count: 2, wheelchair: false, allowSplit: false, ...over });

test('FIX-demo-findings T5 ① 기본값은 첫 등급 1매, 휠체어석·2순위·분리 허용 없음이다(ADR-0212 결정 1). 등급이 없으면 null', () => {
  assert.deepEqual(defaultWish(TIERS), { firstTierId: 'R', count: 1, wheelchair: false, allowSplit: false });
  assert.deepEqual(defaultWish([{ tierId: 'A' }, { tierId: 'R' }]), { firstTierId: 'A', count: 1, wheelchair: false, allowSplit: false }, '받은 차례의 첫 등급');
  assert.equal(defaultWish([]), null);
});

test('FIX-demo-findings T5 ② 그 회차 등급이고 매수가 1부터 한도까지면 받는다(한도와 같은 값, 다른 2순위 포함)', () => {
  for (const w of [wish({ count: 1 }), wish({ count: LIMIT }), wish({ secondTierId: 'A' }), wish({ wheelchair: true, allowSplit: true }), defaultWish(TIERS)]) assert.equal(validWish(w, TIERS, LIMIT), true, JSON.stringify(w));
});

test('FIX-demo-findings T5 ③ 매수가 한도 밖이거나 정수가 아니면 거절한다', () => {
  for (const count of [0, -1, LIMIT + 1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) assert.equal(validWish(wish({ count }), TIERS, LIMIT), false, String(count));
  assert.equal(validWish(wish({ count: 2 }), TIERS, 1), false, '한도가 줄면 그 한도로 본다');
});

test('FIX-demo-findings T5 ④ 그 회차에 없는 등급이거나 2순위가 1순위와 같으면 거절한다', () => {
  for (const over of [{ firstTierId: 'VIP' }, { firstTierId: '' }, { secondTierId: 'VIP' }, { secondTierId: 'S' }]) assert.equal(validWish(wish(over), TIERS, LIMIT), false, JSON.stringify(over));
  assert.equal(validWish(wish(), [], LIMIT), false, '등급 목록이 비었다');
});
