// 대기실 화면을 다시 그릴지 가르는 값(SCR-007 ⑤, ADR-0437)
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { viewShapeOf } = await import('../src/live/view-shape.ts');
const LOBBY = { state: 'lobby', phase: 'countdown', openAt: 1_000, seedHash: 'ab', offline: false };

test('SCR-007 ⑤ 로비에 있는 동안 운영 공지나 비상 처리 공지가 오면 다시 그린다', () => {
  assert.notEqual(viewShapeOf({ ...LOBBY, lobbyBanner: '입장이 늦어집니다' }), viewShapeOf(LOBBY));
  assert.notEqual(viewShapeOf({ ...LOBBY, phase: 'delayed', emergency: true }), viewShapeOf({ ...LOBBY, phase: 'delayed' }));
});

test('SCR-007 앞 인원·진행률·예상 시간·받은 시각만 바뀌면 다시 그리지 않는다', () => {
  const waiting = { state: 'waiting', ahead: 120, progress: 10, etaSec: 60, lastSyncAt: 1 };
  assert.equal(viewShapeOf({ ...waiting, ahead: 90, progress: 20, etaSec: null, lastSyncAt: 2 }), viewShapeOf(waiting));
  assert.notEqual(viewShapeOf({ state: 'waiting' }), viewShapeOf(waiting));
});

test('SCR-007 끊긴 화면은 마지막으로 받은 시각을 글로 적으므로 그 값이 바뀌면 다시 그린다', () => {
  assert.notEqual(viewShapeOf({ ...LOBBY, offline: true, lastSyncAt: 1 }), viewShapeOf({ ...LOBBY, offline: true, lastSyncAt: 2 }));
});

test('SCR-007 값이 없는 것과 꺼진 것, 칸의 차례는 가르지 않는다', () => {
  assert.equal(viewShapeOf({ phase: 'countdown', state: 'lobby', openAt: 1_000, seedHash: 'ab', soldOutTiers: [], banner: '' }), viewShapeOf(LOBBY));
});
