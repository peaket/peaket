// 팬 세션 가게(ADR-0202 결정 2, BUILD_ORDER HOT-321): 한 번 받기, 401·실패의 나눔, 늦게 온 답 버리기
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toMember } from './member.ts';
import { createFanSessionStore as createStore } from './session-store.ts';

/** session.ts가 잇는 모양: 서버 답은 화면 값으로 바꾸고, 401은 로그인 전(null)으로 준다 */
const createFanSessionStore = ({ fetchMe, isUnauthorized, ...deps }) =>
  createStore({
    ...deps,
    fetchMember: () =>
      fetchMe().then((me) => toMember(me), (e) => {
        if (isUnauthorized(e)) return null;
        throw e;
      }),
  });

const unauthorized = Object.assign(new Error('401'), { status: 401 });
const tick = () => new Promise((r) => setTimeout(r, 0));

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((a, b) => ((resolve = a), (reject = b)));
  return { promise, resolve, reject };
}

test('처음 듣기 시작할 때 한 번만 받는다(두 부품·StrictMode 두 번 구독), 듣기만 하면 받지 않는다', async () => {
  let calls = 0;
  const s = createFanSessionStore({ apiAvailable: () => true, fetchMe: async () => (calls++, { nickname: '지민', signupCompleted: true, verified: true }), isUnauthorized: () => false });
  const offListen = s.listen(() => {});
  await tick();
  assert.equal(calls, 0, '듣기만 하면 받지 않는다');
  assert.deepEqual(s.get(), { status: 'loading' });
  const seen = [];
  const off1 = s.subscribe(() => seen.push(s.get().status));
  const off2 = s.subscribe(() => {});
  off2();
  s.subscribe(() => {});
  await tick();
  assert.equal(calls, 1);
  assert.equal(s.get().status, 'member');
  assert.equal(s.get().me.name, '지민');
  assert.deepEqual(seen, ['member']);
  off1();
  offListen();
});

test('401(갱신 뒤에도)이면 비로그인, 5xx·연결 실패는 모름, API 출처가 없으면 부르지 않고 비로그인', async () => {
  const guest = createFanSessionStore({ apiAvailable: () => true, fetchMe: async () => Promise.reject(unauthorized), isUnauthorized: (e) => e === unauthorized });
  guest.subscribe(() => {});
  await tick();
  assert.deepEqual(guest.get(), { status: 'guest' });

  const down = createFanSessionStore({ apiAvailable: () => true, fetchMe: async () => Promise.reject(new Error('503')), isUnauthorized: (e) => e === unauthorized });
  down.subscribe(() => {});
  await tick();
  assert.deepEqual(down.get(), { status: 'unknown' });

  let called = false;
  const noApi = createFanSessionStore({ apiAvailable: () => false, fetchMe: async () => ((called = true), {}), isUnauthorized: () => false });
  noApi.subscribe(() => {});
  await tick();
  assert.deepEqual(noApi.get(), { status: 'guest' });
  assert.equal(called, false);
});

test('다시 받기: 받는 동안 지금 값을 두고, 늦게 온 앞선 답은 버린다', async () => {
  const answers = [];
  const s = createFanSessionStore({
    apiAvailable: () => true,
    fetchMe: () => {
      const d = deferred();
      answers.push(d);
      return d.promise;
    },
    isUnauthorized: () => false,
  });
  s.subscribe(() => {});
  await tick(); // 첫 요청은 다음 작업에서 나간다(FIX-tbt T3)
  answers[0].resolve({ nickname: '지민', signupCompleted: true, verified: false });
  await tick();
  assert.equal(s.get().me.verified, false);
  // 본인확인 뒤 다시 받기 두 번: 두 번째 답이 먼저 오고, 첫 번째(옛) 답이 늦게 온다
  const first = s.refresh();
  const second = s.refresh();
  assert.equal(s.get().me.verified, false, '받는 동안 지금 값');
  answers[2].resolve({ nickname: '지민', signupCompleted: true, verified: true });
  await second;
  answers[1].resolve({ nickname: '지민', signupCompleted: true, verified: false });
  await first;
  assert.equal(s.get().me.verified, true, '늦게 온 옛 답은 버린다');
});

test('페이지 보관에서 돌아온 때: 이미 받기 시작했을 때만 다시 받는다', async () => {
  let calls = 0;
  let result = { nickname: '지민', signupCompleted: true, verified: true };
  const s = createFanSessionStore({ apiAvailable: () => true, fetchMe: async () => (calls++, result), isUnauthorized: (e) => e === unauthorized });
  await s.refreshIfStarted();
  assert.equal(calls, 0);
  s.subscribe(() => {});
  await tick();
  // 그 사이 로그아웃했다
  result = Promise.reject(unauthorized);
  await s.refreshIfStarted();
  assert.equal(calls, 2);
  assert.deepEqual(s.get(), { status: 'guest' });
});

// 첫 화면을 붙이는 작업에서 회원 정보 받기를 뺀다(docs/frontend.md §5.8 '첫 화면을 붙이는 작업을 짧게 둔다' ③, 계획 docs/review/plans/FIX-tbt-2026-12-15.md §4 T3)
/** 부른 요청을 모아 두고 시험이 답한다 */
function heldStore() {
  const requests = [];
  const store = createFanSessionStore({
    apiAvailable: () => true,
    fetchMe: () => {
      const d = deferred();
      requests.push(d);
      return d.promise;
    },
    isUnauthorized: () => false,
  });
  return { store, requests };
}
const member = (nickname) => ({ nickname, signupCompleted: true, verified: true });

test('NFR-012 FIX-tbt T3 ① 첫 구독의 받기는 듣기를 시작한 작업이 끝난 뒤 다음 작업에서 시작한다', async () => {
  const { store, requests } = heldStore();
  store.subscribe(() => {});
  assert.equal(requests.length, 0, '구독한 자리에서 요청이 나갔다');
  // 프라미스 뒤처리(마이크로태스크)는 같은 작업이다
  for (let i = 0; i < 10; i++) await Promise.resolve();
  assert.equal(requests.length, 0, '같은 작업 안에서 요청이 나갔다');
  assert.deepEqual(store.get(), { status: 'loading' });
  await tick();
  assert.equal(requests.length, 1);
  requests[0].resolve(member('지민'));
  await tick();
  assert.equal(store.get().status, 'member');
  assert.equal(store.get().me.name, '지민');
});

test('NFR-012 FIX-tbt T3 ② 다음 작업을 기다리는 사이 refresh()를 부르면 그 자리에서 받고, 요청은 한 번뿐이다', async () => {
  const { store, requests } = heldStore();
  store.subscribe(() => {});
  const refreshed = store.refresh();
  assert.equal(requests.length, 1, 'refresh()는 바로 받는다(구독이 먼저 보내지 않았다)');
  await tick();
  assert.equal(requests.length, 1, '미뤄 둔 첫 받기가 또 나갔다');
  requests[0].resolve(member('지민'));
  await refreshed;
  assert.equal(store.get().status, 'member');
  assert.equal(store.get().me.name, '지민');
});

test('NFR-012 FIX-tbt T3 ③ 첫 구독을 같은 작업에서 떼고 다시 구독해도(StrictMode의 차례) 요청은 한 번 나가고, 답하면 member다', async () => {
  const { store, requests } = heldStore();
  const off = store.subscribe(() => {});
  off();
  const seen = [];
  store.subscribe(() => seen.push(store.get().status));
  await tick();
  assert.equal(requests.length, 1, '첫 구독을 떼면서 미뤄 둔 받기가 사라졌거나 두 번 나갔다');
  requests[0].resolve(member('지민'));
  await tick();
  assert.deepEqual(seen, ['member']);
  assert.equal(store.get().me.name, '지민');
});

test('NFR-012 FIX-tbt T3 ④ 다음 작업을 기다리는 사이 refreshIfStarted()를 불러도 요청은 한 번이고, 답하면 member다', async () => {
  const { store, requests } = heldStore();
  store.subscribe(() => {});
  // 여기서 바로 받을지 미뤄 둔 받기에 맡길지는 정하지 않는다
  const refreshed = store.refreshIfStarted();
  await tick();
  assert.equal(requests.length, 1);
  requests[0].resolve(member('지민'));
  await refreshed;
  await tick();
  assert.equal(store.get().status, 'member');
  assert.equal(store.get().me.name, '지민');
});

test('LCH-150 서버가 잠깐 바빠 모름이 되어도 조금 뒤 다시 물어 로그인으로 돌아온다. 정한 횟수만 묻는다', async () => {
  let calls = 0;
  const until = async (isDone) => { for (let i = 0; i < 50 && !isDone(); i += 1) await new Promise((r) => setTimeout(r, 2)); };
  const busy = createFanSessionStore({
    apiAvailable: () => true,
    fetchMe: async () => { calls += 1; if (calls === 1) throw new Error('429'); return { nickname: '지민', signupCompleted: true, verified: true }; },
    isUnauthorized: () => false,
    retryDelaysMs: [1, 1],
  });
  const seen = [];
  busy.subscribe(() => seen.push(busy.get().status));
  await until(() => busy.get().status === 'member');
  assert.deepEqual(seen, ['unknown', 'member']);

  calls = 0;
  const down = createFanSessionStore({ apiAvailable: () => true, fetchMe: async () => { calls += 1; throw new Error('503'); }, isUnauthorized: () => false, retryDelaysMs: [1, 1] });
  down.subscribe(() => {});
  await until(() => calls === 3);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(calls, 3);
  assert.deepEqual(down.get(), { status: 'unknown' });
});

test('LCH-150 로그인한 것을 안 뒤의 다시 받기가 실패해도 로그인 전으로 보이지 않는다', async () => {
  let isDown = false;
  const s = createFanSessionStore({ apiAvailable: () => true, fetchMe: async () => { if (isDown) throw new Error('503'); return { nickname: '지민', signupCompleted: true, verified: true }; }, isUnauthorized: () => false, retryDelaysMs: [] });
  s.subscribe(() => {});
  await tick();
  isDown = true;
  await s.refresh();
  assert.equal(s.get().status, 'member');
});
