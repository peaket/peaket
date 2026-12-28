// 입장 현황 값 → 입장 탭 화면 값(SCR-029, model/gate-status.ts).
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { test } from 'node:test';

register('../ui/board.test.resolve.mjs', import.meta.url);
const { gateStatusViewOf } = await import('./gate-status.ts');

const NOW = Date.parse('2026-10-25T08:12:30Z');
const device = (over = {}) => ({ deviceId: 'd-1', name: '동문-01', placement: { gateZone: '동문', mode: 'IN' }, ready: true, lastSyncAt: new Date(NOW - 150_000).toISOString(), pendingUploads: 2, ...over });
const tile = (view, label) => view.tiles.find((t) => t.label === label);

test('SCR-029 늦은 동기화는 입장 중에만 경보로 보고, 정확히 2분은 늦은 것이 아니다', () => {
  const late = gateStatusViewOf({ devices: [device()] }, { nowMs: NOW, isEntryOpen: true });
  assert.equal(late.devices[0].isLate, true);
  assert.equal(tile(late, '가장 오래된 동기화').isBreached, true);
  const closed = gateStatusViewOf({ devices: [device()] }, { nowMs: NOW, isEntryOpen: false });
  assert.equal(closed.devices[0].isLate, false);
  const edge = gateStatusViewOf({ devices: [device({ lastSyncAt: new Date(NOW - 120_000).toISOString() })] }, { nowMs: NOW, isEntryOpen: true });
  assert.equal(edge.devices[0].isLate, false);
});

test('SCR-029 티켓이 있는 구역은 입장이 없어도 0명으로 보이고, 응답에 칸이 없으면 세지 못한 것이다', () => {
  const v = gateStatusViewOf({ devices: [], entriesByZone: { 동문: 30 }, ticketsByZone: { 동문: 120, 서문: 80 }, checksByReason: {} }, { nowMs: NOW, isEntryOpen: true });
  assert.deepEqual(v.zones, [
    { zone: '동문', entered: '30명 / 120장', percent: 25 },
    { zone: '서문', entered: '0명 / 80장', percent: 0 },
  ]);
  assert.equal(tile(v, '확인 필요').text, '0건');
  const bare = gateStatusViewOf({}, { nowMs: NOW, isEntryOpen: true });
  assert.equal(bare.zones, null);
  assert.equal(tile(bare, '확인 필요').text, null);
  assert.equal(tile(bare, '처리하지 않은 이상 표시').text, null);
});
