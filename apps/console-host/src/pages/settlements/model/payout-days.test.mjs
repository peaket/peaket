// SCR-049 ① 지급이 있는 날의 탭
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { payoutDaysAround, payoutDaysOf } from './payout-days.ts';

const batch = (payoutDate, isAwaiting = false) => ({ payoutDate, isAwaiting });

test('SCR-049 ①-1 묶음을 지급일로 모으고 승인 대기를 센다', () => {
  assert.deepEqual(payoutDaysOf([batch('2026-12-31', true), batch('2026-12-24'), batch('2026-12-31')]), [
    { date: '2026-12-24', count: 1, awaiting: 0 },
    { date: '2026-12-31', count: 2, awaiting: 1 },
  ]);
});

test('SCR-049 ①-2 고른 날과 오늘은 묶음이 없어도 고를 수 있고, 고른 날 앞뒤 일곱 날만 보인다', () => {
  const days = payoutDaysOf(Array.from({ length: 20 }, (_, i) => batch(`2026-11-${String(i + 1).padStart(2, '0')}`)));
  const shown = payoutDaysAround(days, '2026-11-10', ['2026-12-29']).map((d) => d.date);
  assert.deepEqual([shown.length, shown[0], shown.at(-1)], [7, '2026-11-07', '2026-11-13']);
  assert.deepEqual(payoutDaysAround([], '2026-12-30', ['2026-12-29']).map((d) => d.date), ['2026-12-29', '2026-12-30']);
  assert.equal(payoutDaysAround(days, '2026-12-29', ['2026-12-29']).at(-1).date, '2026-12-29');
});
