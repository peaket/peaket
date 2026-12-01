// SCR-026 1분 주기 조회 운전자(d5 §6.9, docs/frontend.md §4.4.3, ADR-0091).
// 가짜 타이머로 60초 시작·정지, 탭 숨김 정지·다시 보임 즉시 조회, 연타 방지, 실패 뒤 재시도와 이전 값 유지를 본다.
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { test } from 'node:test';

register('../../../shared/lib/test-ts-resolve.mjs', import.meta.url);
const { createLivePoller, freshnessOf, LIVE_POLL_INTERVAL_MS, LIVE_STALE_AFTER_MS } = await import('./live-poll.ts');

const SNAPSHOT = {
  asOf: '2026-10-25T11:22:00+09:00',
  nextUpdateAt: '2026-10-25T11:23:00+09:00',
  sold: 1204,
  remaining: 1196,
};

/** setTimeout/clearTimeout만 흉내 내는 가짜 타이머. advance()가 때가 된 일을 지금 시각 순서로 실행한다 */
function fakeTimers() {
  let now = 0;
  let nextId = 0;
  const tasks = new Map();
  return {
    setTimeout(fn, ms) {
      const id = ++nextId;
      tasks.set(id, { at: now + ms, fn });
      return id;
    },
    clearTimeout(handle) {
      tasks.delete(handle);
    },
    advance(ms) {
      now += ms;
      let ran = true;
      while (ran) {
        ran = false;
        for (const [id, task] of [...tasks]) {
          if (task.at > now) continue;
          tasks.delete(id);
          task.fn();
          ran = true;
        }
      }
    },
    get pending() {
      return tasks.size;
    },
  };
}

/** fetch가 곧바로 끝나는 약속이라 마이크로태스크만 풀어 주면 된다 */
async function flush() {
  for (let i = 0; i < 30; i++) await Promise.resolve();
}

test('SCR-026 ④ 화면을 열면 바로 한 번, 60초마다 조회하고 멈추면 더 부르지 않는다', async () => {
  const timers = fakeTimers();
  const calls = [];
  const poller = createLivePoller({
    fetchSnapshot: async () => {
      calls.push(1);
      return SNAPSHOT;
    },
    onChange: () => {},
    timers,
    intervalMs: LIVE_POLL_INTERVAL_MS,
  });

  poller.start();
  await flush();
  assert.equal(calls.length, 1, 'start()는 바로 한 번 묻는다');
  assert.deepEqual(poller.getState().snapshot, SNAPSHOT);

  timers.advance(LIVE_POLL_INTERVAL_MS - 1);
  await flush();
  assert.equal(calls.length, 1, '60초가 되기 전에는 묻지 않는다');

  timers.advance(1);
  await flush();
  assert.equal(calls.length, 2, '60초가 지나면 한 번 더 묻는다');

  poller.stop();
  assert.equal(timers.pending, 0, '멈추면 예약을 지운다');
  timers.advance(LIVE_POLL_INTERVAL_MS * 3);
  await flush();
  assert.equal(calls.length, 2, '멈춘 뒤에는 부르지 않는다');
});

test('SCR-026 ④ 탭을 숨기면 멈추고, 다시 보이면 바로 한 번 묻는다', async () => {
  const timers = fakeTimers();
  const calls = [];
  const poller = createLivePoller({
    fetchSnapshot: async () => {
      calls.push(1);
      return SNAPSHOT;
    },
    onChange: () => {},
    timers,
  });

  poller.start();
  await flush();
  assert.equal(calls.length, 1);

  poller.setVisible(false);
  assert.equal(poller.getState().paused, true);
  assert.equal(timers.pending, 0, '숨기면 예약을 지운다');
  timers.advance(LIVE_POLL_INTERVAL_MS * 2);
  await flush();
  assert.equal(calls.length, 1, '숨긴 동안에는 묻지 않는다');

  poller.setVisible(true);
  await flush();
  assert.equal(poller.getState().paused, false);
  assert.equal(calls.length, 2, '다시 보이면 바로 한 번 묻는다');

  timers.advance(LIVE_POLL_INTERVAL_MS);
  await flush();
  assert.equal(calls.length, 3, '다시 보인 뒤에는 60초 주기가 이어진다');

  poller.stop();
});

test('SCR-026 1분 갱신은 수동 새로고침과 겹쳐도 한 번만 보낸다(연타 방지)', async () => {
  const timers = fakeTimers();
  const calls = [];
  let release;
  const poller = createLivePoller({
    fetchSnapshot: () => {
      calls.push(1);
      return new Promise((resolve) => {
        release = resolve;
      });
    },
    onChange: () => {},
    timers,
  });

  poller.start();
  assert.equal(calls.length, 1);
  poller.refresh();
  poller.refresh();
  assert.equal(calls.length, 1, '조회 중에는 새 요청을 보내지 않는다');
  assert.equal(poller.getState().fetching, true);

  release(SNAPSHOT);
  await flush();
  assert.equal(poller.getState().fetching, false);

  poller.refresh();
  assert.equal(calls.length, 2, '앞 조회가 끝나면 수동 새로고침이 간다');
  poller.stop();
});

test('SCR-026 ③ 5xx·네트워크 오류는 한 줄로 알리고 60초 뒤 다시 시도한다', async () => {
  const timers = fakeTimers();
  let calls = 0;
  const poller = createLivePoller({
    fetchSnapshot: async () => {
      calls += 1;
      if (calls === 1) throw Object.assign(new Error('down'), { status: 503 });
      return SNAPSHOT;
    },
    onChange: () => {},
    timers,
  });

  poller.start();
  await flush();
  assert.equal(poller.getState().snapshot, null, '첫 조회 실패면 값이 없다');
  assert.equal(poller.getState().loading, false);
  assert.equal(poller.getState().failures, 1);
  assert.equal(poller.getState().error?.status, 503);
  assert.match(poller.getState().error?.message ?? '', /서버가 응답하지 못했습니다/);

  timers.advance(LIVE_POLL_INTERVAL_MS);
  await flush();
  assert.equal(calls, 2, '실패해도 다음 주기에 다시 묻는다');
  assert.deepEqual(poller.getState().snapshot, SNAPSHOT);
  assert.equal(poller.getState().failures, 0);
  assert.equal(poller.getState().error, null);
  poller.stop();
});

test('SCR-026 ③ 갱신이 실패해도 이전 값을 지우지 않는다', async () => {
  const timers = fakeTimers();
  let calls = 0;
  const poller = createLivePoller({
    fetchSnapshot: async () => {
      calls += 1;
      if (calls === 1) return SNAPSHOT;
      throw new TypeError('Failed to fetch');
    },
    onChange: () => {},
    timers,
  });

  poller.start();
  await flush();
  timers.advance(LIVE_POLL_INTERVAL_MS);
  await flush();

  assert.deepEqual(poller.getState().snapshot, SNAPSHOT, '마지막 성공 값을 그대로 둔다');
  assert.equal(poller.getState().failures, 1);
  assert.match(poller.getState().error?.message ?? '', /서버에 연결하지 못했습니다/);
  poller.stop();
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
