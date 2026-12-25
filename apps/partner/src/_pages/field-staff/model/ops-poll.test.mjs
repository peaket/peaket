// SCR-037 현장 운영 주기 조회의 규칙(docs/frontend.md §4.4.6, ADR-0091): 다음에 언제 묻는지와 '오래된 값'.
// 화면이 정말 그때 묻는지, 숨기고 다시 볼 때, 실패 뒤 값 유지는 ../poll-queries.test.mjs가 화면을 열어 본다.
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { test } from 'node:test';

register('../../../shared/lib/render.test.resolve.mjs', import.meta.url);
const { OPS_STALE_MS, opsFlagsPoll, opsStatusFreshnessOf, opsStatusPoll } = await import('./ops-poll.ts');

const queryOf = (data) => ({ queryHash: 'q', state: { status: 'success', error: null, errorUpdatedAt: 0, errorUpdateCount: 0, dataUpdateCount: 1, data } });
const isAround = (delay, ms) => assert.ok(delay >= ms * 0.8 && delay <= ms * 1.2, `${delay}ms는 ${ms}ms ±20%가 아니다`);

test('SCR-037 ③ 현황은 10초마다, 숨긴 탭은 60초마다 묻는다(±20%)', () => {
  isAround(opsStatusPoll(true)(queryOf({})), 10_000);
  isAround(opsStatusPoll(false)(queryOf({})), 60_000);
});

test('SCR-037 ③ 이상 표시는 첫 장만 폈을 때 30초마다 묻고, 여러 장을 폈으면 멈춘다', () => {
  isAround(opsFlagsPoll(queryOf(undefined)), 30_000);
  isAround(opsFlagsPoll(queryOf({ pages: [{}] })), 30_000);
  assert.equal(opsFlagsPoll(queryOf({ pages: [{}, {}] })), false);
});

test('SCR-037 ③ 30초 넘게 새 값이 없으면 오래된 값이다', () => {
  assert.equal(opsStatusFreshnessOf({ updatedAt: 1_000, failures: 0 }, 1_000 + OPS_STALE_MS).stale, false);
  assert.equal(opsStatusFreshnessOf({ updatedAt: 1_000, failures: 0 }, 1_001 + OPS_STALE_MS).stale, true);
  assert.equal(opsStatusFreshnessOf({ updatedAt: null, failures: 0 }, 99_999).stale, false);
  assert.equal(opsStatusFreshnessOf({ updatedAt: null, failures: 2 }, 10_000).stale, true);
});
