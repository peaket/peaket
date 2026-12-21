import { test } from 'node:test';
import assert from 'node:assert/strict';
import { holdClock, purchaseClock } from './hold-clock.ts';

test('FE-T49 ① CMP-014 홀드·세션 남은 시간은 초 단위로 올림하고 1분 이하이면 warning이며 음수는 0:00이다', () => {
  assert.deepEqual(holdClock(419_001), { text: '좌석 7:00', ariaLabel: '좌석 남은 시간 7분 0초', tone: 'normal' });
  assert.deepEqual(holdClock(60_000), { text: '좌석 1:00', ariaLabel: '좌석 남은 시간 1분 0초', tone: 'warning' });
  assert.deepEqual(holdClock(-5), { text: '좌석 0:00', ariaLabel: '좌석 남은 시간 0분 0초', tone: 'warning' });
  assert.deepEqual(purchaseClock(1_499_001), { text: '세션 25:00', ariaLabel: '남은 예매 세션 시간 25분 0초', tone: 'normal' });
  assert.deepEqual(purchaseClock(60_000), { text: '세션 1:00', ariaLabel: '남은 예매 세션 시간 1분 0초', tone: 'warning' });
  assert.deepEqual(purchaseClock(-5), { text: '세션 0:00', ariaLabel: '남은 예매 세션 시간 0분 0초', tone: 'warning' });
});
