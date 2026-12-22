// SCR-020 ④ 초대 링크의 URL 조각 토큰 읽기(d5 §6.1 ④, identity §6.1 'URL 조각의 비밀 처리', ADR-0065 결정 10).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { forgetInviteLinkInRouter, takeInviteLink } from './invite-token.ts';

const TOKEN = 'Ab0_-'.repeat(8) + 'xyz';

/** 브라우저 주소와 기록. replaceState가 주소를 실제로 바꾼다 */
function browserAt(url, state = { __NA: true, tree: 'next' }) {
  const calls = [];
  const w = {
    location: new URL(url),
    history: {
      state,
      replaceState(data, _unused, next) {
        calls.push({ data, next });
        w.history.state = data;
        w.location = new URL(next, w.location);
      },
    },
  };
  return { w, calls };
}

test('SCR-020 ④ 초대 토큰은 # 뒤에서 읽고 바로 주소에서 지우며, 경로·쿼리와 라우터 기록 상태는 남긴다', () => {
  const { w, calls } = browserAt(`https://partner.peaket.example/invite?theme=dark#token=${TOKEN}`);
  const state = w.history.state;
  assert.deepEqual(takeInviteLink(w), { kind: 'token', token: TOKEN });
  assert.equal(w.location.href, 'https://partner.peaket.example/invite?theme=dark');
  assert.deepEqual(calls, [{ data: state, next: '/invite?theme=dark' }]);
});

test('SCR-020 ④ 한 번 읽은 뒤에는 같은 주소에서 토큰을 다시 얻지 못한다', () => {
  const { w } = browserAt(`https://partner.peaket.example/invite#token=${TOKEN}`);
  takeInviteLink(w);
  assert.deepEqual(takeInviteLink(w), { kind: 'none' });
});

test('SCR-020 ④ 잘린 토큰·빈 토큰·다른 글자가 섞인 토큰은 쓰지 않고 주소에서는 지운다', () => {
  for (const bad of ['', TOKEN.slice(1), `${TOKEN}a`, `${TOKEN.slice(1)}!`]) {
    const { w } = browserAt(`https://partner.peaket.example/invite#token=${encodeURIComponent(bad)}`);
    assert.deepEqual(takeInviteLink(w), { kind: 'broken' }, bad);
    assert.equal(w.location.hash, '', bad);
  }
});

test('SCR-020 ④ 쿼리로 온 token과 본문 건너뛰기 조각(#main)은 초대 링크로 보지 않고 주소도 건드리지 않는다', () => {
  for (const url of [`https://partner.peaket.example/invite?token=${TOKEN}`, 'https://partner.peaket.example/invite#main', 'https://partner.peaket.example/invite']) {
    const { w, calls } = browserAt(url);
    assert.deepEqual(takeInviteLink(w), { kind: 'none' }, url);
    assert.deepEqual(calls, [], url);
  }
});

test('SCR-020 ④ 지운 주소를 Next 라우터에도 알린다: 상태 없이 부르고, 새 조각이 있으면 건드리지 않는다', () => {
  const { w, calls } = browserAt('https://partner.peaket.example/invite?theme=dark');
  forgetInviteLinkInRouter(w);
  assert.deepEqual(calls, [{ data: null, next: '/invite?theme=dark' }]);

  const other = browserAt('https://partner.peaket.example/invite#main');
  forgetInviteLinkInRouter(other.w);
  assert.deepEqual(other.calls, []);
});
