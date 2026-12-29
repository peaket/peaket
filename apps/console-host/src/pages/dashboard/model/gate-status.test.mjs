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
    { zone: '동문', entered: '30명 / 120장', percent: 25, pace: null, trend: null },
    { zone: '서문', entered: '0명 / 80장', percent: 0, pace: null, trend: null },
  ]);
  assert.equal(tile(v, '확인 필요').text, '0건');
  const bare = gateStatusViewOf({}, { nowMs: NOW, isEntryOpen: true });
  assert.equal(bare.zones, null);
  assert.equal(tile(bare, '확인 필요').text, null);
  assert.equal(tile(bare, '처리하지 않은 이상 표시').text, null);
});

const INSIGHTS = { recentEntriesByZone: { 동문: 12 }, recentMinutes: 5, falseRejectCandidates: 2, openFlagsByKind: { DUPLICATE: 3, SOMETHING_NEW: 1 }, overridesByLead: [3, 1], lateFirstKeys: { count: 6, tickets: 120 }, unreportedDevices: 1, missedChangesByDevice: { 'd-1': 1000 }, entryTrend: { from: '2026-10-25T08:00:00Z', stepSeconds: 60, zones: { 동문: [1, 0, 4], 서문: [2, 0, 1] } } };

test('SCR-029 관제 집계는 분당 입장·잘못 거부 후보·책임자별 예외 통과를 보이고, 모르는 표시 종류의 코드는 드러내지 않는다', () => {
  const v = gateStatusViewOf({ devices: [device({ staffLoggedIn: false })], entriesByZone: { 동문: 30 }, ticketsByZone: { 동문: 120, 서문: 80 }, overrideCount: 4, insights: INSIGHTS, judgeP95Seconds: 0.18 }, { nowMs: NOW, isEntryOpen: true });
  assert.deepEqual(v.zones.map((z) => z.pace), ['분당 2.4명', '분당 0명']);
  assert.deepEqual(v.trend.labels, ['17:00', '17:01', '17:02']);
  assert.deepEqual(v.trend.counts, [3, 0, 5]);
  assert.match(v.trend.summary, /모두 8명, 가장 많은 1분은 17:02의 5명/);
  assert.equal(tile(v, '예외 통과').meta, '책임자 1: 3건 · 책임자 2: 1건');
  assert.equal(tile(v, '잘못 거부했을 수 있는 스캔').text, '2건');
  assert.match(tile(v, '입장 시작 뒤 첫 키 등록').meta, /5%/);
  assert.equal(tile(v, '스캔 판정 시간 p95').text, '180ms');
  assert.deepEqual(v.flags.map((f) => f.label), ['중복 입장', '기타 표시']);
  assert.deepEqual([v.devices[0].signedIn, v.devices[0].missed], ['로그인 안 함', '1,000건 이상']);
});

test('SCR-029 보고하지 않은 기기는 마감한 뒤에만 세고, 관제 집계가 없으면 0이 아니라 세지 못한 것이다', () => {
  const at = (over) => tile(gateStatusViewOf({ devices: [], ...over }, { nowMs: NOW, isEntryOpen: false }), '마감 뒤 보고하지 않은 기기');
  assert.equal(at({ insights: INSIGHTS }).text, '마감 전');
  assert.equal(at({ insights: INSIGHTS, entryClosedAt: '2026-10-25T12:00:00Z' }).text, '1대');
  assert.equal(at({ entryClosedAt: '2026-10-25T12:00:00Z' }).text, null);
  const bare = gateStatusViewOf({ devices: [device()] }, { nowMs: NOW, isEntryOpen: true });
  assert.equal(tile(bare, '잘못 거부했을 수 있는 스캔').text, null);
  assert.equal(bare.flags, null);
  assert.equal(bare.trend, null);
  assert.deepEqual([bare.devices[0].signedIn, bare.devices[0].missed], ['모름', '—']);
});
