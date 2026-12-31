// 고른 회차를 화면끼리 이어 쓰는 규칙과 회차를 알아보는 글(ADR-0650)
import assert from 'node:assert/strict';
import test from 'node:test';
import { register } from 'node:module';

register('../../../pages/dashboard/ui/board.test.resolve.mjs', import.meta.url);

const { eventLabelOf, eventPhaseOf, extraOpenTextOf, unknownEventLabel } = await import('./event-text.ts');

const EVENT = { title: 'LUMEN 콘서트', status: 'SCHEDULED', openAt: '2026-12-01T11:00:00Z', saleEndsAt: '2026-12-27T09:00:00Z', startsAt: '2026-12-28T09:00:00Z' };

test('OPS-380 회차 고르기 ⑤ 공연 이름과 KST 공연 시각으로 적고, 이름을 모르면 ID 끝자리만 적는다', () => {
  assert.equal(eventLabelOf(EVENT), 'LUMEN 콘서트 · 12/28(월) 18:00 KST');
  assert.equal(unknownEventLabel('0190f3a1-7c2e-7a00-8000-00002b3c4e01'), '회차 …2b3c4e01');
});

test('XO-T13 ③ 예정된 추가 오픈만 KST 시각으로 적고, 정각부터는 적지 않는다(ADR-0707)', () => {
  const at = Date.parse('2026-12-13T11:00:00Z');
  const event = { ...EVENT, extraOpenAt: '2026-12-13T11:00:00Z' };
  assert.equal(extraOpenTextOf(event, at - 1), '추가 오픈 12/13(일) 20:00 KST');
  assert.deepEqual([extraOpenTextOf(event, at), extraOpenTextOf(EVENT, at - 1)], [null, null]);
});

test('OPS-380 회차 고르기 ⑥ 지금이 어느 때인지 경계 시각까지 가른다', () => {
  const at = (iso, event = EVENT) => eventPhaseOf(event, Date.parse(iso));
  assert.equal(at('2026-12-01T10:59:59Z'), '판매 전');
  assert.equal(at('2026-12-01T11:00:00Z'), '판매 중');
  assert.equal(at('2026-12-27T09:00:00Z'), '공연 전');
  assert.equal(at('2026-12-28T09:00:00Z'), '공연 시작 뒤');
  assert.equal(at('2026-12-01T11:00:00Z', { ...EVENT, status: 'CANCELLED' }), '취소됨');
  assert.equal(at('2026-12-01T11:00:00Z', { ...EVENT, status: 'POSTPONED' }), '연기됨');
});
