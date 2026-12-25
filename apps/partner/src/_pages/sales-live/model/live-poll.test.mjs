// SCR-026 판매 현황 주기 조회의 규칙(d5 §6.9, docs/frontend.md §4.4.3, ADR-0091): 다음에 언제 묻는지와 '갱신 늦음'.
// 화면이 정말 그때 묻는지, 숨기고 다시 볼 때, 실패 뒤 값 유지, 연타는 ../live-queries.test.mjs가 화면을 열어 본다.
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { test } from 'node:test';

register('../../../shared/lib/render.test.resolve.mjs', import.meta.url);
const { livePollDelay, livePollErrorOf, freshnessOf, LIVE_HIDDEN_INTERVAL_MS, LIVE_POLL_INTERVAL_MS, LIVE_SPREAD_MS, LIVE_STALE_AFTER_MS } = await import('./live-poll.ts');

const NOW = Date.parse('2026-10-25T02:22:20.000Z');
/** 22:20에 받은 값. 다음 집계는 nextIn 뒤다 */
const queryOf = (nextIn, over = {}) => ({
  queryHash: 'q',
  state: { status: 'success', error: null, errorUpdatedAt: 0, errorUpdateCount: 0, dataUpdateCount: 1, dataUpdatedAt: NOW, data: { nextUpdateAt: new Date(NOW + nextIn).toISOString() }, ...over },
});

test('SCR-026 ④ 다음 집계 시각에 0~5초를 더한 때 묻는다', () => {
  assert.equal(livePollDelay(true, 0)(queryOf(40_000)), 40_000);
  assert.equal(livePollDelay(true, LIVE_SPREAD_MS)(queryOf(40_000)), 45_000);
  const delay = livePollDelay(true)(queryOf(40_000));
  assert.ok(delay >= 40_000 && delay <= 45_000, String(delay));
});

test('SCR-026 ④ 같은 값이면 언제 그려도 같은 간격이다. 그릴 때마다 타이머가 처음부터 다시 돌지 않는다', () => {
  assert.equal(livePollDelay(true)(queryOf(40_000)), livePollDelay(true)(queryOf(40_000)));
});

test('SCR-026 ④ 이미 지났거나, 1분보다 멀거나, 읽을 수 없는 집계 시각은 믿지 않고 1분 뒤에 묻는다', () => {
  for (const nextIn of [-1, 0, 60_001, 3_600_000]) assert.equal(livePollDelay(true, 0)(queryOf(nextIn)), LIVE_POLL_INTERVAL_MS, String(nextIn));
  assert.equal(livePollDelay(true, 0)(queryOf(0, { data: { nextUpdateAt: '모름' } })), LIVE_POLL_INTERVAL_MS);
  assert.equal(livePollDelay(true, 0)(queryOf(0, { data: undefined, dataUpdatedAt: 0 })), LIVE_POLL_INTERVAL_MS);
});

test('SCR-026 ③ 실패하면 1분 뒤에 묻고, 서버가 더 늦게 오라고 하면(Retry-After) 그보다 이르게 묻지 않는다', () => {
  const failed = (retryAfter) => queryOf(10_000, { status: 'error', error: { status: 503, retryAfter }, errorUpdatedAt: NOW, errorUpdateCount: 1 });
  assert.equal(livePollDelay(true, 0)(failed(null)), LIVE_POLL_INTERVAL_MS);
  assert.equal(livePollDelay(true, 0)(failed('5')), LIVE_POLL_INTERVAL_MS);
  const later = livePollDelay(true, 0)(failed('120'));
  assert.ok(later >= 120_000 && later <= 144_000, String(later));
});

test('SCR-026 ④ 숨긴 탭은 5분마다 묻는다(ADR-0091)', () => {
  assert.equal(livePollDelay(false, 0)(queryOf(40_000)), LIVE_HIDDEN_INTERVAL_MS);
  assert.equal(LIVE_HIDDEN_INTERVAL_MS, 300_000);
});

test('SCR-026 ③ 5xx와 연결 오류를 서버 원문 없이 한 줄로 바꾼다', () => {
  assert.equal(livePollErrorOf({ status: 503, title: 'raw' }).status, 503);
  assert.match(livePollErrorOf({ status: 503, title: 'raw' }).message, /서버가 응답하지 못했습니다/);
  assert.match(livePollErrorOf(new TypeError('Failed to fetch')).message, /서버에 연결하지 못했습니다/);
});

test('SCR-026 ③ 두 번 잇달아 실패하거나 3분 넘게 지나면 갱신 늦음이다', () => {
  const asOf = '2026-10-25T11:22:00+09:00';
  const at = (seconds) => Date.parse(asOf) + seconds * 1000;
  assert.deepEqual(freshnessOf({ asOf }, at(12), 0), { stale: false, ageSeconds: 12 });
  assert.equal(freshnessOf({ asOf }, at(12), 1).stale, false);
  assert.equal(freshnessOf({ asOf }, at(12), 2).stale, true, '두 번 실패하면 경고');
  assert.equal(freshnessOf({ asOf }, at(LIVE_STALE_AFTER_MS / 1000 + 1), 0).stale, true, '3분 넘게 오래되면 경고');
  assert.deepEqual(freshnessOf(null, at(0), 0), { stale: false, ageSeconds: null });
});
