// 비밀번호를 바꿔야 하는 관제 세션의 카드(ADR-0605, SCR-028, d5 §7.1, FR-028, auth-controls §3.5).
// 실제 셸(ConsoleLayout)을 열고, 서버 대역이 이 세션에 주는 답(바꾸기·로그아웃·갱신 밖은 모두 403)만 바꾼다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement, useState } from 'react';
import { QueryClientProvider, useQuery } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { freshQueryClient, ok, open, serverOf, status } from '../../shared/lib/test-render.mjs';

const ME = '/v1/ops/auth/sessions/me';
const TOKENS = '/v1/ops/auth/access-tokens';
const PASSWORD = '/v1/ops/auth/password-changes';
const PASSKEYS = '/v1/ops/auth/passkeys';
const ALLOWED = new Set([`POST ${PASSWORD}`, `DELETE ${ME}`, `POST ${TOKENS}`]);
const REFUSED = status(403, 'password-change-required');
const TITLE = '비밀번호를 바꿔 주세요';
const OLD = 'old-passphrase-0001';
const NEW = 'river lantern quiet oak';

globalThis.EventSource ??= class extends EventTarget {
  close() {}
};
globalThis.document ??= { visibilityState: 'visible', title: '', addEventListener() {} };

/** 비밀번호를 바꿀 때까지 허용한 셋 밖을 모두 403으로 답하는 서버 */
function lockable({ locked = true, ...routes } = {}) {
  const server = serverOf({
    [`GET ${ME}`]: ok({ adminAccountId: '0b8f1f2e-4a1d-4c1e-9b5a-0000000000a1', role: 'commander', displayName: '민호', designations: [] }),
    [`GET ${PASSKEYS}`]: ok({ items: [{ passkeyId: 'p1', name: '업무 노트북', createdAt: '2026-12-01T00:00:00Z', lastUsedAt: null }] }),
    [`DELETE ${ME}`]: status(204),
    [`POST ${PASSWORD}`]: () => {
      server.locked = false;
      return status(204)();
    },
    ...routes,
  });
  server.locked = locked;
  server.routes = new Proxy(server.routes, { get: (all, key) => (server.locked && /^[A-Z]+ \//.test(String(key)) && !ALLOWED.has(key) ? REFUSED : all[key]) });
  return server;
}

/** 서버 값을 읽고 글을 적는 화면. 다시 마운트되면 적은 글이 사라진다 */
async function draftPage() {
  const { passkeysQuery } = await import('../../pages/login/model/passkeys.ts');
  return function Draft() {
    const { data, refetch } = useQuery(passkeysQuery);
    const [text, setText] = useState('');
    return createElement(
      'div',
      null,
      createElement('h1', null, '메모 화면'),
      createElement('p', null, data ? `패스키 ${data.length}개` : '아직 없음'),
      createElement('button', { type: 'button', onClick: () => void refetch() }, '새로 읽기'),
      createElement('input', { id: 'draft', value: text, onChange: (e) => setText(e.target.value) }),
      createElement('output', null, `적은 글: ${text}`),
    );
  };
}

async function openShell(t, server) {
  let router;
  const s = await open(t, {
    pathname: '/draft',
    server,
    wide: true,
    screen: async () => {
      document.body.classList = { add() {}, remove() {}, toggle() {}, contains: () => false };
      window.scrollTo = () => {};
      const { ConsoleLayout } = await import('./ConsoleLayout.tsx');
      // 새 문서처럼: 앞 시험의 유휴 시계를 잊고, 문서를 연 것을 사람 입력으로 친다
      const { forgetSessionTouched, markHumanInput } = await import('../../shared/lib/session-clock.ts');
      forgetSessionTouched();
      markHumanInput();
      const Draft = await draftPage();
      router = createMemoryRouter(
        [
          { path: '/login', element: createElement('p', null, '로그인 화면') },
          { element: createElement(ConsoleLayout), children: [{ path: '/draft', element: createElement(Draft) }, { path: '/other', element: createElement('h1', null, '다른 화면') }] },
        ],
        { initialEntries: ['/draft'] },
      );
      return createElement(QueryClientProvider, { client: await freshQueryClient() }, createElement(RouterProvider, { router }));
    },
  });
  return Object.assign(s, { goTo: async (to) => { await router.navigate(to); await s.settle(); } });
}
const field = (s, name) => s.all((n) => n.id === `mc-pw-${name}`)[0];
const hasCard = (s) => s.all((n) => n.tag === 'h1' && n.children.join('').trim() === TITLE).length === 1;
const cardAppears = (s) => s.until(() => hasCard(s) && field(s, 'current'), '비밀번호를 바꿔야 하는 카드');
async function change(s, { next = NEW, again = next } = {}) {
  await s.change(field(s, 'current'), OLD);
  await s.change(field(s, 'next'), next);
  await s.change(field(s, 'again'), again);
  await s.click(s.button('비밀번호 바꾸기'));
}
const bodies = (s) => s.server.calls.filter((c) => c.method === 'POST' && c.path === PASSWORD).map((c) => JSON.parse(c.body));

test('I-T53 ⑭ AC-T4 처음 열면 셸과 화면 없이 카드만 보이고, 바꾸면 열려던 화면이 보인다', async (t) => {
  const s = await openShell(t, lockable());
  await cardAppears(s);
  assert.ok(!s.text().includes('메모 화면'));
  assert.ok(!s.text().includes('민호'));
  assert.ok(!s.text().includes('확인하지 못했습니다'), '오류로 보이지 않는다');
  await change(s);
  await s.until(() => s.text().includes('패스키 1개') && !hasCard(s), '열려던 화면');
  assert.ok(s.text().includes('민호'));
  assert.ok(s.text().includes('비밀번호를 바꿨습니다'));
  assert.deepEqual(bodies(s), [{ currentPassword: OLD, newPassword: NEW }]);
  await s.goTo('/other');
  assert.ok(!s.text().includes('비밀번호를 바꿨습니다'), '화면을 옮기면 안내를 거둔다');
});

test('I-T53 ⑮ 쓰던 중에 이 상태가 되면 가렸다가, 바꾼 뒤 적던 글을 그대로 돌려준다. 가린 동안 다른 요청을 보내지 않는다', async (t) => {
  const server = lockable({ locked: false });
  const s = await openShell(t, server);
  await s.until(() => s.text().includes('패스키 1개'), '화면');
  await s.change(s.all((n) => n.id === 'draft')[0], '인계 사항');
  server.locked = true;
  await s.click(s.button('새로 읽기'));
  await cardAppears(s);
  assert.doesNotMatch(s.shownText(), /메모 화면|민호/, '셸과 화면이 가려진다');
  const before = s.server.calls.length;
  const { requestOpsSession } = await import('../../shared/api/session.ts');
  await assert.rejects(requestOpsSession(), { status: 403, type: 'password-change-required' });
  assert.equal(s.server.calls.length, before);
  await change(s);
  await s.until(() => !hasCard(s), '카드가 사라짐');
  assert.match(s.shownText(), /적은 글: 인계 사항/);
  await s.until(() => s.server.count('GET', PASSKEYS) === 3, '처음, 거절, 바꾼 뒤');
});

test('I-T53 ⑯ 서버가 거절하면 카드와 적은 값을 두고 까닭을 알리며, 두 번 적은 새 비밀번호가 다르면 보내지 않는다', async (t) => {
  const s = await openShell(t, lockable({ [`POST ${PASSWORD}`]: status(422, 'current-password-invalid') }));
  await cardAppears(s);
  await change(s, { again: 'other lantern quiet oak' });
  assert.deepEqual(bodies(s), []);
  await change(s);
  await s.until(() => s.text().includes('지금 비밀번호가 맞지 않습니다'), '거절');
  assert.ok(hasCard(s));
  assert.equal(field(s, 'next').props.value, NEW);
});

test('I-T53 ⑰ 접근 토큰이 끝났으면 한 번 갱신해 다시 보내고, 세션이 끝났으면 다시 로그인하라고 알린다', async (t) => {
  let fresh = false;
  let refresh = () => ((fresh = true), status(204)());
  const server = lockable({
    [`POST ${TOKENS}`]: () => refresh(),
    [`POST ${PASSWORD}`]: () => {
      if (!fresh) return status(401)();
      server.locked = false;
      return status(204)();
    },
  });
  const s = await openShell(t, server);
  await cardAppears(s);
  refresh = () => status(401, 'refresh-token-invalid')();
  await change(s);
  await s.until(() => s.text().includes('로그인이 만료되었습니다'), '세션 끝');
  assert.equal(bodies(s).length, 1);
  refresh = () => ((fresh = true), status(204)());
  await s.click(s.button('비밀번호 바꾸기'));
  await s.until(() => s.text().includes('패스키 1개'), '화면');
  assert.equal(bodies(s).length, 3);
});

test('I-T53 ⑱ 카드에서 로그아웃하면 세션을 끝내고 로그인 화면으로 가며, 다음 로그인 요청은 막히지 않는다', async (t) => {
  const s = await openShell(t, lockable({ 'POST /v1/ops/auth/sessions': ok({ next: 'TOTP', loginStep: 'a'.repeat(43), expiresInSeconds: 300 }) }));
  await cardAppears(s);
  await s.click(s.button('로그아웃'));
  await s.until(() => s.text().includes('로그인 화면'), '로그인 화면');
  assert.equal(s.server.count('DELETE', ME), 1);
  s.server.locked = false;
  const { submitPassword } = await import('../../pages/login/model/login.ts');
  assert.equal((await submitPassword({ email: 'a@ops.peaket.example', password: OLD })).kind, 'totp');
});

test('I-T53 ⑲ 비밀번호를 바꾸기 전에 보낸 요청이 늦게 거절돼도 카드를 다시 띄우지 않고, 다른 403은 카드를 띄우지 않는다', async () => {
  const { watchPasswordGate, isPasswordGateClosed, openPasswordGate } = await import('../../shared/api/password-gate.ts');
  const refusal = (type) => Object.assign(new Error(type), { status: 403, type });
  let answer;
  const api = watchPasswordGate({ request: () => new Promise((_, no) => { answer = no; }), send: () => Promise.reject(refusal('reauth-required')) });
  const op = { operationId: 'getOpsAuthPasskeys', method: 'GET' };
  await assert.rejects(api.send(op));
  assert.equal(isPasswordGateClosed(), false);
  const late = api.request(op);
  openPasswordGate();
  answer(refusal('password-change-required'));
  await assert.rejects(late);
  assert.equal(isPasswordGateClosed(), false);
});
