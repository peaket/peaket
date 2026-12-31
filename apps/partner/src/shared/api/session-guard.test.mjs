// ADR-0505 ①② 파트너 화면의 401 다루기(docs/frontend.md §4.2.5 '파트너 화면의 401', ADR-0079 결정 11).
// 가짜는 API 클라이언트(응답 차례)와 갱신 결과뿐이다. 판단(갱신할지·다시 보낼지·로그인으로 보낼지)은 진짜 session-guard가 한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AUTH_ANSWER_OPERATIONS, guardSession, isSessionUnauthorized, loginHrefFor } from './session-guard.ts';

const READ = { operationId: 'listPartnerProducts', method: 'GET', path: '/v1/partner/products', host: 'partner-api', kind: 'read' };
const LOGIN = { operationId: 'createPartnerAuthSession', method: 'POST', path: '/v1/partner/auth/sessions', host: 'partner-api', kind: 'write' };

const err = (status, type = 'about:blank') => Object.assign(new Error(`HTTP ${status}`), { status, type });

/** 응답 차례대로 답하는 클라이언트. 값이면 성공, 오류면 던진다 */
function scripted(...answers) {
  const calls = [];
  const next = async (op) => {
    calls.push(op.operationId);
    const a = answers.shift();
    if (a instanceof Error) throw a;
    return a;
  };
  return { calls, client: { request: next, send: async (op) => ({ data: await next(op), status: 200, headers: new Headers() }) } };
}

function deps({ refresh = 'ok', human = true } = {}) {
  const d = {
    refreshes: 0,
    logins: 0,
    marked: 0,
    pending: null,
    refresh: async () => {
      d.refreshes++;
      return typeof refresh === 'function' ? refresh() : refresh;
    },
    refreshedAt: 0,
    humanActiveSinceRefresh: () => human && d.refreshedAt === 0,
    lastRefreshAt: () => d.refreshedAt,
    markRefreshed: () => {
      d.marked++;
      d.refreshedAt = Date.now();
    },
    onNextHumanInput: (fn) => {
      d.pending ??= fn;
    },
    goLogin: () => {
      d.logins++;
    },
  };
  return d;
}

test('ADR-0505 ① 401이면 갱신 한 번 뒤 원래 요청을 한 번 다시 보내고 그 답을 돌려준다', async () => {
  const { client, calls } = scripted(err(401), { items: [] });
  const d = deps();
  const out = await guardSession(client, d).request(READ);
  assert.deepEqual(out, { items: [] });
  assert.equal(calls.length, 2);
  assert.equal(d.refreshes, 1);
  assert.equal(d.marked, 1);
  assert.equal(d.logins, 0);
});

test('ADR-0505 ①-1 옛 토큰으로 보낸 요청의 401이 갱신이 끝난 뒤에 오면, 다시 갱신하지 않고 새 토큰으로 한 번 더 보낸다', async () => {
  // 화면을 열면 요청 여럿이 함께 나간다. 첫 401이 갱신을 끝낸 뒤 둘째 401이 도착하면 그사이 사람 입력이 없다
  let failLate;
  const late = new Promise((_resolve, reject) => (failLate = () => reject(err(401))));
  const answers = { listPartnerProducts: [err(401), { items: [] }], getPartnerProduction: [late, { title: '공연' }] };
  const request = async (op) => {
    const a = await answers[op.operationId].shift();
    if (a instanceof Error) throw a;
    return a;
  };
  const d = deps();
  const guarded = guardSession({ request, send: request }, d);
  const second = guarded.request({ ...READ, operationId: 'getPartnerProduction' });
  assert.deepEqual(await guarded.request(READ), { items: [] });
  failLate();
  assert.deepEqual(await second, { title: '공연' });
  assert.equal(d.refreshes, 1);
  assert.equal(d.logins, 0);
});

test('ADR-0505 ① 갱신이 401로 거절되면 로그인 화면으로 보내고 원래 401을 던진다', async () => {
  const { client, calls } = scripted(err(401));
  const d = deps({ refresh: 'rejected' });
  await assert.rejects(guardSession(client, d).request(READ), (e) => e.status === 401);
  assert.equal(calls.length, 1, '거절이면 다시 보내지 않는다');
  assert.equal(d.logins, 1);
});

test('ADR-0505 ① 다시 보낸 요청도 401이면 로그인 화면으로 보낸다', async () => {
  const { client } = scripted(err(401), err(401));
  const d = deps();
  await assert.rejects(guardSession(client, d).request(READ), (e) => e.status === 401);
  assert.equal(d.refreshes, 1, '갱신은 한 번만 한다');
  assert.equal(d.logins, 1);
});

test('ADR-0505 ① 갱신이 일시 장애면 로그인으로 보내지 않고 503 refresh-unavailable을 던진다', async () => {
  const { client } = scripted(err(401));
  const d = deps({ refresh: 'unavailable' });
  await assert.rejects(guardSession(client, d).request(READ), (e) => e.status === 503 && e.type.endsWith('/refresh-unavailable'));
  assert.equal(d.logins, 0);
});

test('ADR-0505 ① 사람 입력이 없었으면 갱신하지 않고 401을 그대로 던지며, 다음 입력 때 갱신해 거절이면 로그인으로 보낸다(ADR-0079 결정 11)', async () => {
  const { client, calls } = scripted(err(401));
  const d = deps({ human: false, refresh: 'rejected' });
  await assert.rejects(guardSession(client, d).request(READ), (e) => e.status === 401);
  assert.equal(calls.length, 1);
  assert.equal(d.refreshes, 0, '자동 요청은 갱신하지 않는다');
  assert.equal(d.logins, 0, '입력 전에는 로그인으로 보내지 않는다');
  assert.equal(typeof d.pending, 'function');
  d.pending();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(d.refreshes, 1);
  assert.equal(d.logins, 1);
});

test('ADR-0505 ① 다음 입력 때 갱신이 성공하면 로그인으로 보내지 않는다', async () => {
  const { client } = scripted(err(401));
  const d = deps({ human: false, refresh: 'ok' });
  await assert.rejects(guardSession(client, d).request(READ));
  d.pending();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(d.marked, 1);
  assert.equal(d.logins, 0);
});

test('ADR-0505 ① 같은 창의 동시 401은 갱신 하나로 묶고, 로그인 이동도 한 번만 한다', async () => {
  let release;
  const gate = new Promise((r) => {
    release = r;
  });
  const { client } = scripted(err(401), err(401), err(401));
  const d = deps({ refresh: () => gate.then(() => 'rejected') });
  const g = guardSession(client, d);
  const a = g.request(READ);
  const b = g.request(READ);
  const c = g.send(READ);
  release();
  await Promise.allSettled([a, b, c]);
  assert.equal(d.refreshes, 1);
  assert.equal(d.logins, 1);
});

test('ADR-0505 ① 401이 업무 답인 작업(로그인 등)과 401이 아닌 오류는 건드리지 않는다', async () => {
  const d = deps();
  const login = scripted(err(401, 'admin-login-failed'));
  await assert.rejects(guardSession(login.client, d).request(LOGIN), (e) => e.type === 'admin-login-failed');
  const forbidden = scripted(err(403));
  await assert.rejects(guardSession(forbidden.client, d).request(READ), (e) => e.status === 403);
  assert.equal(d.refreshes, 0);
  assert.equal(d.logins, 0);
  assert.equal(isSessionUnauthorized(LOGIN, err(401)), false);
  assert.equal(isSessionUnauthorized(READ, err(401)), true);
});

test('ADR-0505 ② 로그인 주소는 지금 경로·쿼리를 next로 싣고, 루트와 로그인 화면은 싣지 않는다', () => {
  assert.equal(loginHrefFor('/events/e1', '?tab=live'), `/login?next=${encodeURIComponent('/events/e1?tab=live')}`);
  assert.equal(loginHrefFor('/', ''), '/login');
  assert.equal(loginHrefFor('/login', '?next=/x'), '/login');
});

// ADR-0519 결정 3: 지금 비밀번호가 틀린 것은 422라, 비밀번호 바꾸기의 401은 세션이 끝난 것이다. 나머지 업무 답은 그대로다(FEAT-partner-account-security-2026-12-23)
test('AS-04 ① AS-18 ⑤ 비밀번호 바꾸기의 401만 세션 끝남으로 새로 보고, 로그인·재인증·잠금 해제·초대·로그아웃의 401은 지금처럼 업무 답이다', async () => {
  const CHANGE = { operationId: 'createPartnerAuthPasswordChange', method: 'POST', path: '/v1/partner/auth/password-changes', host: 'partner-api', kind: 'write' };
  assert.equal(isSessionUnauthorized(CHANGE, err(401)), true);
  assert.equal(isSessionUnauthorized(CHANGE, err(422, 'current-password-invalid')), false);
  assert.deepEqual(
    [...AUTH_ANSWER_OPERATIONS].sort(),
    [
      'createPartnerAuthAccessToken',
      'createPartnerAuthInvitationAcceptance',
      'createPartnerAuthInvitationCompletion',
      'createPartnerAuthInvitationPasskey',
      'createPartnerAuthInvitationPasskeyRegistration',
      'createPartnerAuthInvitationPassword',
      'createPartnerAuthInvitationTotpConfirmation',
      'createPartnerAuthInvitationTotpEnrollment',
      'createPartnerAuthReauthentication',
      'createPartnerAuthSession',
      'createPartnerAuthUnlock',
      'createPartnerAuthUnlockLink',
      'deleteMyPartnerAuthSession',
    ],
  );
  const { client, calls } = scripted(err(401), undefined);
  const d = deps();
  await guardSession(client, d).request(CHANGE);
  assert.deepEqual([calls.length, d.refreshes, d.logins], [2, 1, 0]);
});

test('AS-01 ⑮ 다른 403은 지금처럼 그대로 부른 쪽에 던진다', async () => {
  for (const type of ['reauth-required', 'forbidden', 'about:blank', 'partner-admin-required']) {
    const d = deps();
    await assert.rejects(guardSession(scripted(err(403, type)).client, d).request(READ), { status: 403, type });
    assert.deepEqual([d.refreshes, d.logins], [0, 0]);
  }
});
