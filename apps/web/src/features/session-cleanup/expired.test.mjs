// 앱 시작 때 만료된 저장물 지우기(docs/frontend.md §3.12, §6 FE-T13).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sweepExpiredStorage } from './expired.ts';

const NOW = Date.parse('2026-12-24T12:00:00+09:00');
const MIN = 60_000;
const DAY = 24 * 60 * MIN;

const storage = (entries) => {
  const m = new Map(Object.entries(entries).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
  return { getItem: (k) => m.get(k) ?? null, removeItem: (k) => m.delete(k), key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; }, keys: () => [...m.keys()].sort() };
};

test('FE-T13 앱을 시작할 때 2일 지난 대기 값·만료된 재입장 대기표·30분 지난 시각 보정값을 지우고, 살아 있는 값과 나이를 정하지 않은 값은 남긴다 [ASVS v5.0.0-14.2.4]', () => {
  const s = storage({
    'peaket.queue.fresh': { savedAt: NOW - 2 * DAY, preverifyToken: 'pv' },
    'peaket.queue.old': { savedAt: NOW - 2 * DAY - 1, ticket: { queueTicket: 'qt' } },
    // 보정한 시각으로 적어 느린 기기 시계보다 앞선 값도 살아 있는 대기표다
    'peaket.queue.ahead': { savedAt: NOW + 10 * MIN, ticket: { queueTicket: 'qt' } },
    'peaket.queue.broken': '{',
    'peaket.queue.live.resume': { savedAt: NOW - MIN, untilMs: NOW - DAY, queueTicket: 'qt' },
    'peaket.queue.done.resume': { savedAt: NOW - MIN, untilMs: NOW - DAY - 1, queueTicket: 'qt' },
    'peaket.device': 'x'.repeat(22),
    'peaket.recentSearches': ['겨울'],
    'peaket.theme': 'dark',
    'peaket.wishQueue': [{ at: NOW - 30 * DAY }],
    'peaket.autoassign.e1': { v: 1, savedAt: NOW - 30 * DAY },
  });
  sweepExpiredStorage(s, NOW);
  assert.deepEqual(s.keys(), ['peaket.autoassign.e1', 'peaket.device', 'peaket.queue.ahead', 'peaket.queue.fresh', 'peaket.queue.live.resume', 'peaket.recentSearches', 'peaket.theme', 'peaket.wishQueue']);
});

test('FE-T13 시각 보정값은 30분까지 남기고, 기기 시계가 되감겨 앞날로 보이는 값은 지운다', () => {
  for (const [at, kept] of [[NOW - 30 * MIN, true], [NOW - 30 * MIN - 1, false], [NOW + 1, false]]) {
    const s = storage({ 'peaket.clock': { offsetMs: 10, sampledAt: at, rttMs: 5 } });
    sweepExpiredStorage(s, NOW);
    assert.equal(s.keys().length === 1, kept, String(at - NOW));
  }
});

test('FE-T13 저장소가 없거나 던져도 멈추지 않는다', () => {
  sweepExpiredStorage(null, NOW);
  sweepExpiredStorage({ get length() { throw new DOMException('막힘', 'SecurityError'); }, key: () => null, getItem: () => null, removeItem: () => {} }, NOW);
});
