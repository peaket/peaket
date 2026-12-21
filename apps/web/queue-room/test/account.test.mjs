// 대기실 머리 계정 요약(GET /v1/identity/me, ADR-0202·0481): 닉네임·아바타 첫 문자소를 읽고, 401은 한 번 갱신 뒤 다시 묻는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accountFromSummary, loadAccount } from '../src/live/account.ts';

const reply = (status, body = null) => ({ status, body, retryAfterMs: null, problem: null });

test('계정 요약을 머리 표시 값으로: 닉네임과 첫 문자소, 가입 전(null·빈 값)은 회원, 꼴이 틀리면 버린다', () => {
  assert.deepEqual(accountFromSummary({ nickname: '지민', signupCompleted: true, verified: true }), { name: '지민', initial: '지' });
  assert.equal(accountFromSummary({ nickname: '👩‍🎤루멘', signupCompleted: true, verified: false }).initial, '👩‍🎤');
  assert.deepEqual(accountFromSummary({ nickname: null, signupCompleted: false, verified: false }), { name: '회원', initial: '회' });
  assert.deepEqual(accountFromSummary({ nickname: '', signupCompleted: false, verified: false }), { name: '회원', initial: '회' });
  for (const bad of [null, undefined, '지민', [], {}, { nickname: 12 }, { nickname: '가'.repeat(65) }]) {
    assert.equal(accountFromSummary(bad), null, JSON.stringify(bad));
  }
});

test('계정 요약: 200이면 한 번만 부르고 값을 돌려준다', async () => {
  const calls = [];
  let refreshes = 0;
  const deps = {
    net: { getFan: async (url) => (calls.push(url), reply(200, { nickname: '지민', signupCompleted: true, verified: true })) },
    api: 'https://api.peaket.example',
    refresh: async () => ((refreshes++, 'ok')),
  };
  assert.deepEqual(await loadAccount(deps), { name: '지민', initial: '지' });
  assert.deepEqual(calls, ['https://api.peaket.example/v1/identity/me']);
  assert.equal(refreshes, 0);
});

test('계정 요약: 401이면 토큰을 한 번 갱신하고 다시 부르며, 갱신이 거절·장애이거나 또 401이면 null', async () => {
  const run = async (answers, refreshed) => {
    const calls = [];
    let refreshes = 0;
    const result = await loadAccount({
      net: { getFan: async (url) => (calls.push(url), answers.shift()) },
      api: 'https://api',
      refresh: async () => ((refreshes++, refreshed)),
    });
    return { result, calls: calls.length, refreshes };
  };
  const me = { nickname: '지민', signupCompleted: true, verified: true };
  assert.deepEqual(await run([reply(401), reply(200, me)], 'ok'), { result: { name: '지민', initial: '지' }, calls: 2, refreshes: 1 });
  assert.deepEqual(await run([reply(401)], 'rejected'), { result: null, calls: 1, refreshes: 1 });
  assert.deepEqual(await run([reply(401)], 'unavailable'), { result: null, calls: 1, refreshes: 1 });
  assert.deepEqual(await run([reply(401), reply(401)], 'ok'), { result: null, calls: 2, refreshes: 1 });
});

test('계정 요약: 비로그인·서버 오류·연결 실패·꼴이 틀린 응답은 null이고 대기열 흐름을 막지 않는다', async () => {
  for (const [getFan, refreshExpected] of [
    [async () => reply(401), 1],
    [async () => reply(500), 0],
    [async () => Promise.reject(new Error('net')), 0],
    [async () => reply(200, { nickname: 1 }), 0],
  ]) {
    let refreshes = 0;
    const result = await loadAccount({
      net: { getFan },
      api: 'https://api',
      refresh: async () => {
        refreshes++;
        return 'rejected';
      },
    });
    assert.equal(result, null);
    assert.equal(refreshes, refreshExpected);
  }
});
