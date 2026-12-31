// 추가 오픈 흐름의 순수 부분 시험. 서버에는 보내지 않는다.
import assert from 'node:assert/strict';
import test from 'node:test';
import { earliestExtraOpen, longSaleSchedule, salesWithoutReserved } from './lib/reserved-seats.mjs';

const HOUR = 3_600_000;

test('FR-076 추가 오픈 시각: 5분 단위이고 24시간 뒤보다 늦으며, 회차의 판매 종료보다 앞이다', () => {
  for (const now of ['2027-01-01T00:00:00Z', '2027-01-01T00:03:59.999Z', '2027-01-01T00:04:30Z'].map(Date.parse)) {
    const opensAt = earliestExtraOpen(now);
    assert.equal(opensAt % (5 * 60_000), 0);
    assert.ok(opensAt > now + 24 * HOUR && opensAt <= now + 24 * HOUR + 6 * 60_000);
    const schedule = longSaleSchedule(now);
    assert.ok(opensAt < Date.parse(schedule.startsAt) - 24 * HOUR);
    assert.ok(Date.parse(schedule.startsAt) - 24 * HOUR <= Date.parse(schedule.entryOpensAt) && schedule.startsAt < schedule.endsAt);
  }
});

test('FR-076 유보석을 뺀 판매 숫자: 유보석은 남은 좌석이 아니고 판매율의 분모에서도 빠진다', () => {
  assert.deepEqual(salesWithoutReserved({ total: 12, sold: 1, reserved: 5 }), { remaining: 6, soldPercent: 14 });
  assert.deepEqual(salesWithoutReserved({ total: 12, sold: 2, reserved: 2 }), { remaining: 8, soldPercent: 20 });
  assert.deepEqual(salesWithoutReserved({ total: 5, sold: 0, reserved: 5 }), { remaining: 0, soldPercent: null });
});
