import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHECKOUT_GRACE_MS, clearQueueResume, clearSelectionDeadline, SELECTION_BUDGET_MS, selectionDeadlineMs, writeSelectionDeadline } from './queue-session.ts';

function kv() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}

test('FE-T49 ② 좌석 선택 시한은 입장 토큰마다 25분이고, 같은 토큰이면 새로고침해도 유지된다', () => {
  const s = kv();
  const first = selectionDeadlineMs('e1', 'tok-a', s, 1_000);
  assert.equal(first, 1_000 + SELECTION_BUDGET_MS);
  assert.equal(selectionDeadlineMs('e1', 'tok-a', s, 60_000), first);
  const next = selectionDeadlineMs('e1', 'tok-b', s, 60_000);
  assert.equal(next, 60_000 + SELECTION_BUDGET_MS);
});

test('FE-T49 ② 세션이 끝나면 선택 시한과 재입장 대기표를 지운다', () => {
  const session = kv();
  const local = kv();
  selectionDeadlineMs('e1', 'tok-a', session, 1_000);
  local.setItem('peaket.queue.e1.resume', JSON.stringify({ queueTicket: 'qt', untilMs: 9_999_999, savedAt: 1_000 }));
  clearSelectionDeadline('e1', session);
  clearQueueResume('e1', local);
  assert.equal(session.getItem('peaket.selection.e1'), null);
  assert.equal(local.getItem('peaket.queue.e1.resume'), null);
});

test('세션 시한을 서버 값(연장·결제 진입 3분)으로 덮어쓰고, 결제 3분 경계 상수를 노출한다', () => {
  const s = kv();
  selectionDeadlineMs('e1', 'tok-a', s, 1_000);
  const extended = 1_000 + SELECTION_BUDGET_MS + CHECKOUT_GRACE_MS;
  writeSelectionDeadline('e1', 'tok-a', extended, s);
  assert.equal(selectionDeadlineMs('e1', 'tok-a', s, 200_000), extended);
  assert.equal(CHECKOUT_GRACE_MS, 3 * 60_000);
});
