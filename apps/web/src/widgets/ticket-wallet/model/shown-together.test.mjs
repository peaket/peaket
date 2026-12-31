// 같은 회차의 표를 한 장씩 넘겨 보이기(SCR-013, O-T62, ADR-0708 결정 7)
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { groupsShownTogether, swipeStepOf, ticketsShownTogether } from './shown-together.ts';

const card = (ticketId, over = {}) => ({ ticketId, eventId: 'ev-1', badge: '사용 가능', showQr: true, ...over });
const ids = (cards) => cards.map((c) => c.ticketId);

test('O-T62 ① 같은 회차에서 QR을 보일 수 있는 표만 넘기고, 이미 들어간 표는 뒤로 보낸다', () => {
  const cards = [card('t1', { badge: '입장함' }), card('t2'), card('t3', { eventId: 'ev-2' }), card('t4', { badge: '종이 표', showQr: false }), card('t5', { badge: '받은 티켓' })];
  assert.deepEqual(ids(ticketsShownTogether(cards, 'ev-1')), ['t2', 't5', 't1']);
});

test('O-T62 ④ 다른 기기에서 열리는 표는 넘기지 않고, 나온 표도 들어간 표처럼 뒤로 보낸다', () => {
  const cards = [card('t1', { badge: '퇴장함' }), card('t2', { admissionKeyId: 'other' }), card('t3', { admissionKeyId: 'mine' }), card('t4', { admissionKeyId: null })];
  assert.deepEqual(ids(ticketsShownTogether(cards, 'ev-1', 'mine')), ['t3', 't4', 't1']);
  assert.deepEqual(groupsShownTogether(cards, 'mine').map(ids), [['t3', 't4', 't1']]);
  // 이 기기의 키를 아직 모르면 거르지 않는다
  assert.equal(ticketsShownTogether(cards, 'ev-1').length, 4);
});

test('O-T62 ② 표가 한 장뿐인 회차는 넘길 것이 없다', () => {
  const cards = [card('t1'), card('t2', { eventId: 'ev-2' }), card('t3', { eventId: 'ev-2' }), card('t4', { showQr: false })];
  assert.deepEqual(groupsShownTogether(cards).map(ids), [['t2', 't3']]);
});

test('O-T62 ③ 옆으로 민 것만 넘기고, 짧게 스치거나 화면을 내린 것은 넘기지 않는다', () => {
  assert.deepEqual([swipeStepOf(-60, 5), swipeStepOf(60, -5), swipeStepOf(-40, 0), swipeStepOf(-60, 80)], [1, -1, 0, 0]);
});
