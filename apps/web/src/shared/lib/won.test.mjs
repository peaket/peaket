// 원화·개수 표기(docs/frontend.md §5.8 '첫 화면을 붙이는 작업을 짧게 둔다' ①, 계획 docs/review/plans/FIX-tbt-2026-12-15.md §2의 1·§4 T1).
// 보이는 글은 ko-KR 숫자 서식과 같아야 하고, 정수에서는 그 서식 도구를 부르지 않아야 한다(처음 만들 때 첫 화면을 막는다).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as cart from '../../entities/cart/model.ts';
import * as product from '../../entities/product/model.ts';
import * as production from '../../entities/production/model.ts';

/** 아직 없는 파일이면 파일째가 아니라 시험마다 실패하게 시험 안에서 가져온다. 이름(copy)이 다르면 모듈을 새로 읽는다 */
const loadWon = (copy = 'shared') => import(`./won.ts?copy=${copy}`);

/** 자릿수가 바뀌는 자리와 쉼표 바로 뒤의 0(1,000 · 1,001 · 1,000,000) */
const INTEGERS = [
  [0, '0'],
  [7, '7'],
  [99, '99'],
  [999, '999'],
  [1000, '1,000'],
  [1001, '1,001'],
  [12345, '12,345'],
  [110000, '110,000'],
  [999999, '999,999'],
  [1000000, '1,000,000'],
  [1234567890, '1,234,567,890'],
  [Number.MAX_SAFE_INTEGER, '9,007,199,254,740,991'],
  [-1, '-1'],
  [-999, '-999'],
  [-1000, '-1,000'],
  [-154000, '-154,000'],
  [Number.MIN_SAFE_INTEGER, '-9,007,199,254,740,991'],
];
/** 안전한 정수가 아닌 값. ko-KR 서식은 소수를 셋째 자리까지 반올림한다 */
const OTHERS = [
  [0.5, '0.5'],
  [1234.5, '1,234.5'],
  [1234.5678, '1,234.568'],
  [-1234.5, '-1,234.5'],
  [2 ** 53, '9,007,199,254,740,992'],
];
const ALL = [...INTEGERS, ...OTHERS];

test('NFR-012 FIX-tbt T1 ① 개수는 세 자리마다 쉼표를 넣고, 원화는 그 앞에 ₩를 붙인다(자릿수·음수·소수)', async () => {
  const { formatCount, formatWon } = await loadWon();
  for (const [value, text] of ALL) {
    assert.equal(formatCount(value), text, `formatCount(${value})`);
    assert.equal(formatWon(value), `₩${text}`, `formatWon(${value})`);
  }
});

test('NFR-012 FIX-tbt T1 ② ko-KR 숫자 서식과 같은 글이다(자릿수마다 앞뒤 값, 음수, 소수)', async () => {
  const { formatCount, formatWon } = await loadWon();
  const ko = new Intl.NumberFormat('ko-KR');
  for (let digits = 1; digits <= 15; digits++) {
    for (const near of [-1, 0, 1, 0.25]) {
      for (const sign of [1, -1]) {
        const value = sign * (10 ** digits + near);
        assert.equal(formatCount(value), ko.format(value), `formatCount(${value})`);
        assert.equal(formatWon(value), `₩${ko.format(value)}`, `formatWon(${value})`);
      }
    }
  }
});

test('NFR-012 FIX-tbt T1 ③ 공연 formatWon·상품 won·장바구니 won도 같은 글이다', () => {
  for (const [value, text] of ALL) {
    assert.equal(production.formatWon(value), `₩${text}`, `공연 ${value}`);
    assert.equal(product.won(value), `₩${text}`, `상품 ${value}`);
    assert.equal(cart.won(value), `₩${text}`, `장바구니 ${value}`);
  }
});

/** 진짜 서식 도구를 그대로 부르면서 부른 횟수만 센다 */
function countFormatters(t) {
  const made = t.mock.method(Intl, 'NumberFormat');
  const localized = t.mock.method(Number.prototype, 'toLocaleString');
  return () => ({ NumberFormat: made.mock.callCount(), toLocaleString: localized.mock.callCount() });
}

test('NFR-012 FIX-tbt T1 ④ 정수는 파일을 읽을 때도 적을 때도 Intl.NumberFormat·toLocaleString을 부르지 않는다', async (t) => {
  const calls = countFormatters(t);
  // 새로 읽는다: 파일을 읽을 때 서식 도구를 미리 만들어 두어도 첫 화면을 막는 것은 같다
  const { formatCount, formatWon } = await loadWon('counted');
  for (const [value, text] of INTEGERS) {
    assert.equal(formatCount(value), text);
    assert.equal(formatWon(value), `₩${text}`);
  }
  assert.deepEqual(calls(), { NumberFormat: 0, toLocaleString: 0 });
});

for (const [name, path, fn] of [
  ['공연 formatWon', '../../entities/production/model.ts', 'formatWon'],
  ['상품 won', '../../entities/product/model.ts', 'won'],
  ['장바구니 won', '../../entities/cart/model.ts', 'won'],
]) {
  test(`NFR-012 FIX-tbt T1 ⑤ ${name}: 정수는 Intl.NumberFormat·toLocaleString을 부르지 않는다`, async (t) => {
    const calls = countFormatters(t);
    const format = (await import(`${path}?copy=counted`))[fn];
    for (const [value, text] of INTEGERS) assert.equal(format(value), `₩${text}`);
    assert.deepEqual(calls(), { NumberFormat: 0, toLocaleString: 0 });
  });
}
