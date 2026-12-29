// 로컬 예매 흉내 도구의 순수 부분 시험(dev-traffic.mjs). 서버에는 보내지 않는다.
import assert from 'node:assert/strict';
import test from 'node:test';
import { MAX_RATE, parseArgs, pickSeats, rateAt } from './dev-traffic.mjs';

test('SCR-029 흉내 도구는 한도보다 많이 보내라는 말과 모르는 인자를 받지 않는다', () => {
  assert.equal(parseArgs([]).ok, true);
  assert.equal(parseArgs(['--rate', '5', '--minutes', '2']).rate, 5);
  for (const argv of [['--rate', String(MAX_RATE + 1)], ['--rate', '0'], ['--rate', 'x'], ['--minutes', '0'], ['--event', 'e1'], ['--rate'], ['--host', 'example.com']]) assert.equal(parseArgs(argv).ok, false, argv.join(' '));
});

test('SCR-029 보내는 인원은 평균을 가운데 두고 오르내리며, 늘 0보다 크다', () => {
  const rates = Array.from({ length: 180 }, (_, second) => rateAt(second, 3));
  assert.ok(Math.min(...rates) > 0);
  assert.ok(Math.max(...rates) > 4);
  assert.ok(Math.abs(rates.reduce((a, b) => a + b, 0) / rates.length - 3) < 0.01);
});

test('SCR-029 고른 좌석은 한 구역 안에서 번호가 이어진 하나나 둘이다', () => {
  const sections = [['a1', 'a2', 'a3'], ['b1']];
  const fixed = (...values) => () => values.shift();
  assert.deepEqual(pickSeats(sections, fixed(0, 0.9, 0.99)), ['a2', 'a3']);
  assert.deepEqual(pickSeats(sections, fixed(0, 0.1, 0)), ['a1']);
  assert.deepEqual(pickSeats(sections, fixed(0.9, 0.9, 0)), ['b1']);
});
