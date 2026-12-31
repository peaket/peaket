// 월렛 카드의 양도·부가 상품·예매 취소 버튼 규칙(SCR-013 ③, FR-013, FR-047, POL-018, POL-032)
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ticketActionsOf } from './ticket-actions.ts';

const STARTS = Date.parse('2026-10-25T09:00:00.000Z');
const HOUR = 3_600_000;
const card = { ticketId: 't1', badge: '사용 가능', received: false, startsAt: new Date(STARTS).toISOString(), entryOpensAt: null };
const at = (nowMs, over = {}, offline = false) => ticketActionsOf({ ...card, ...over }, { nowMs, offline });
const usable = (actions) => [actions.transfer, actions.addons, actions.cancel];

test('FR-013 양도는 공연 2시간 전까지, 취소는 공연 시작 전까지 누를 수 있다', () => {
  assert.deepEqual(usable(at(STARTS - 2 * HOUR - 1)), [true, true, true]);
  assert.match(at(STARTS - 48 * HOUR).note, /10\. 25\. \(일\) 16:00까지/);
  assert.deepEqual(usable(at(STARTS - 2 * HOUR)), [false, true, true]);
  assert.deepEqual(usable(at(STARTS - 1)), [false, true, true]);
  assert.deepEqual(usable(at(STARTS)), [false, true, false]);
});

test('FR-013 입장이 공연 2시간 전보다 먼저 시작하면 그때 양도를 닫는다', () => {
  const entryOpensAt = new Date(STARTS - 3 * HOUR).toISOString();
  assert.equal(at(STARTS - 3 * HOUR - 1, { entryOpensAt }).transfer, true);
  assert.equal(at(STARTS - 3 * HOUR, { entryOpensAt }).transfer, false);
});

test('FR-047 양도 요청 중에는 철회부터 하라고 알리고, 받은 표와 끝난 표에는 버튼이 없다', () => {
  const pending = at(STARTS - 48 * HOUR, { badge: '양도 요청 중' });
  assert.deepEqual(usable(pending), [false, true, false]);
  assert.match(pending.note, /철회한 뒤/);
  assert.equal(at(STARTS - 48 * HOUR, { badge: '받은 티켓', received: true }), undefined);
  for (const badge of ['취소 접수됨', '환급됨', '확인 중', '무효', '지난 공연']) assert.equal(at(STARTS - 48 * HOUR, { badge }), undefined, badge);
});

test('FR-047 연기된 공연의 표에도 버튼이 있고 취소된 공연의 표에는 없다', () => {
  assert.deepEqual(usable(at(STARTS - 48 * HOUR, { badge: '일정 변경' })), [true, true, true]);
  assert.equal(at(STARTS - 48 * HOUR, { badge: '공연 취소됨' }), undefined);
});

test('FR-047 오프라인이면 모두 끄고, 시작 시각을 모르면 서버가 판단하게 열어 둔다', () => {
  assert.deepEqual(usable(at(STARTS - 48 * HOUR, {}, true)), [false, false, false]);
  assert.deepEqual(usable(at(STARTS, { startsAt: null })), [true, true, true]);
});

test('BX-T26 ⑧ 종이 표로 받은 티켓은 양도만 막고, 취소와 부가 상품은 온라인 표와 같다', () => {
  for (const badge of ['종이 표', '일정 변경']) assert.deepEqual(usable(at(STARTS - 48 * HOUR, { badge, onPaper: true })), [false, true, true], badge);
  assert.deepEqual(usable(at(STARTS, { badge: '종이 표', onPaper: true })), [false, true, false]);
});
