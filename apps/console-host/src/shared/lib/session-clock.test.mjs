// 관제 유휴 시계(FE-T23, POL-019, ADR-0505 결정 4와 같은 규칙).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hadSession, idlePhaseOf, keepAliveDue, lastHumanInputAt, markSessionTouched, runSessionClock, sessionTouchedAt } from './session-clock.ts';

const MIN = 60_000;

test('FE-T23 ① 갱신 뒤 58분 전까지 active, 58분부터 warning, 60분부터 expired', () => {
  const t = 1_000_000;
  assert.equal(idlePhaseOf(t + 58 * MIN - 1, t), 'active');
  assert.equal(idlePhaseOf(t + 58 * MIN, t), 'warning');
  assert.equal(idlePhaseOf(t + 60 * MIN - 1, t), 'warning');
  assert.equal(idlePhaseOf(t + 60 * MIN, t), 'expired');
});

test('FE-T23 ② 미리 갱신은 갱신 뒤 사람 입력이 있었고 5분이 지났을 때만 한다', () => {
  const t = 1_000_000;
  assert.equal(keepAliveDue(t + 5 * MIN, t, t + MIN), true);
  assert.equal(keepAliveDue(t + 5 * MIN - 1, t, t + MIN), false);
  assert.equal(keepAliveDue(t + 30 * MIN, t, t), false, '입력이 없었다');
});

test('FE-T23 ③ 다른 탭이 세션을 늘리면 이 탭의 시계도 늦춰지고, 앞날의 시각은 지금으로 자른다', async (t) => {
  globalThis.window = new EventTarget();
  const stop = runSessionClock(() => undefined);
  const otherTab = new BroadcastChannel('peaket.console.clock');
  t.after(() => {
    stop();
    otherTab.close();
    delete globalThis.window;
  });
  /** 알림은 보낸 차례대로 온다. 시각이 이보다 늦어질 때까지 기다린다 */
  const laterThan = async (at) => {
    while (sessionTouchedAt() <= at) await new Promise((r) => setTimeout(r, 1));
  };
  assert.equal(hadSession(), false);
  const before = Date.now() - 30 * MIN;
  markSessionTouched(before);
  assert.equal(sessionTouchedAt(), before);
  const shared = Date.now() - MIN;
  otherTab.postMessage({ touchedAt: shared });
  await laterThan(before);
  assert.equal(sessionTouchedAt(), shared);
  otherTab.postMessage({ touchedAt: 'x', inputAt: null });
  otherTab.postMessage({ touchedAt: Date.now() + 600 * MIN, inputAt: Date.now() + 600 * MIN });
  await laterThan(shared);
  assert.ok(sessionTouchedAt() <= Date.now());
  assert.ok(lastHumanInputAt() <= Date.now());
});
