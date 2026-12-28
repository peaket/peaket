// SCR-028 로그인 연결 시험(시험 먼저, docs/architecture.md §8.6). 계약:
// docs/api/openapi.yaml createOpsAuthSession(1·2단계, 401 admin-login-failed·admin-login-code-invalid, 423 admin-account-locked,
// 429 admin-login-busy, 428 human-check-required, 503)·getMyOpsAuthSession(AdminSessionSelf).
// ① 1단계 성공 → TOTP ② 2단계 성공 → /dashboard + 호스트 세션 ③ 401·423·429를 보드 상태로 ④ 네트워크 실패는 세션·이동 없음.
// 가짜 REST는 응답 모양만 계약대로 흉내 낸다(실제 서버와의 짝은 계획의 실제 서버 화면 시험이 본다).
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';

register('../../dashboard/ui/board.test.resolve.mjs', import.meta.url);
globalThis.__PREVIEW__ = false;
globalThis.__OPS_API_ORIGIN__ = 'https://ops-api.test';
globalThis.__CONSOLE_BUILD__ = 'mf';

const SESSIONS = '/v1/ops/auth/sessions';
const ME = '/v1/ops/auth/sessions/me';
const STEP = 'A'.repeat(43);
const EMAIL = 'sujin@ops.peaket.example';

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const problem = (status, type, extra = {}) =>
  new Response(JSON.stringify({ type: `https://problems.peaket.example/${type}`, title: '서버 원문 제목', status, ...extra }), {
    status,
    headers: { 'content-type': 'application/problem+json' },
  });

/** 전역 fetch 자리에 끼우는 가짜 관제 REST. 받은 요청의 메서드·경로·머리·본문·credentials를 적는다 */
function fakeRest() {
  const requests = [];
  const handlers = new Map();
  const fetchImpl = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    const method = (init.method ?? 'GET').toUpperCase();
    const headers = Object.fromEntries(new Headers(init.headers ?? undefined).entries());
    const raw = typeof init.body === 'string' ? init.body : undefined;
    const req = {
      method,
      path: url.pathname,
      headers,
      body: raw === undefined ? undefined : JSON.parse(raw),
      credentials: init.credentials,
    };
    requests.push(req);
    const h = handlers.get(`${method} ${url.pathname}`);
    return h ? h(req) : problem(404, 'not-found');
  };
  return {
    requests,
    on(method, path, handler) {
      handlers.set(`${method} ${path}`, handler);
    },
    sent(method, path) {
      return requests.filter((r) => r.method === method && r.path === path);
    },
    install() {
      globalThis.fetch = fetchImpl;
    },
  };
}

const { submitPassword, submitTotp, completeLogin, LOGIN_MESSAGES } = await import('./login.ts');

test('SCR-028 ① 1단계는 이메일·비밀번호를 POST /v1/ops/auth/sessions에 보내고 loginStep을 TOTP 단계로 넘긴다', async () => {
  const api = fakeRest();
  api.install();
  api.on('POST', SESSIONS, () => json(200, { next: 'TOTP', loginStep: STEP, expiresInSeconds: 300 }));
  const out = await submitPassword({ email: ` ${EMAIL} `, password: 'example-passphrase-01' });
  assert.deepEqual(out, { kind: 'totp', loginStep: STEP, expiresInSeconds: 300 });
  const [sent] = api.sent('POST', SESSIONS);
  assert.deepEqual(sent.body, { email: EMAIL, password: 'example-passphrase-01' }, '이메일 앞뒤 빈칸만 지운다');
  assert.equal(sent.credentials, 'include', '세션 쿠키를 주고받는다(api-client credentialsFor)');
  assert.equal(sent.headers['content-type'], 'application/json');
  assert.equal(api.requests.length, 1);
});

test('SCR-028 ② 2단계 성공 뒤 /me의 역할·이름·지정을 호스트 세션에 넣고 /dashboard로 이동한다', async () => {
  const api = fakeRest();
  api.install();
  api.on('POST', SESSIONS, (req) => (req.body.loginStep ? json(200, { next: 'DONE' }) : json(200, { next: 'TOTP', loginStep: STEP, expiresInSeconds: 300 })));
  api.on('GET', ME, () =>
    json(200, { adminAccountId: 'acc-1', role: 'commander', displayName: '수진', emailMasked: 'su***@ops.peaket.example', designations: ['FRAUD_INVESTIGATOR', 'ACCESS_REVIEWER', 'UNKNOWN'] }),
  );
  const stored = [];
  const moved = [];
  const out = await completeLogin(
    { loginStep: STEP, code: '123456', email: EMAIL },
    { setSession: (s) => stored.push(s), navigate: (p) => moved.push(p) },
  );
  assert.deepEqual(out, { kind: 'done' });
  assert.deepEqual(api.requests.map((r) => `${r.method} ${r.path}`), [`POST ${SESSIONS}`, `GET ${ME}`], 'TOTP 뒤에 세션을 읽는다');
  assert.deepEqual(api.sent('POST', SESSIONS)[0].body, { loginStep: STEP, code: '123456' });
  assert.equal(api.sent('POST', SESSIONS)[0].credentials, 'include');
  assert.deepEqual(moved, ['/dashboard']);
  assert.deepEqual(stored, [
    {
      name: '수진',
      initial: '수',
      email: 'su***@ops.peaket.example',
      role: 'commander',
      designations: ['FRAUD_INVESTIGATOR', 'ACCESS_REVIEWER'],
    },
  ]);
});

test('SCR-028 ③ 401·423·429는 보드 상태(로그인·TOTP 단계·시간 잠금·보호 잠금)와 재시도 정보로 옮긴다', async () => {
  const api = fakeRest();
  api.install();

  api.on('POST', SESSIONS, () => problem(401, 'admin-login-failed', { remainingAttempts: 3, humanCheckRequired: true }));
  const wrongPassword = await submitPassword({ email: EMAIL, password: 'nope' });
  assert.equal(wrongPassword.kind, 'fail');
  assert.equal(wrongPassword.state, '로그인');
  assert.equal(wrongPassword.status, 401);
  assert.equal(wrongPassword.type, 'admin-login-failed');
  assert.equal(wrongPassword.remainingAttempts, 3);
  assert.equal(wrongPassword.humanCheckRequired, true);
  assert.match(wrongPassword.message, /이메일 또는 비밀번호/);
  assert.equal(JSON.stringify(wrongPassword).includes('서버 원문 제목'), false, '서버 title은 화면에 옮기지 않는다');

  api.on('POST', SESSIONS, () => problem(401, 'admin-login-code-invalid', { remainingAttempts: 2 }));
  const wrongCode = await submitTotp({ loginStep: STEP, code: '000000' });
  assert.equal(wrongCode.kind, 'fail');
  assert.equal(wrongCode.state, 'TOTP 단계');
  assert.equal(wrongCode.type, 'admin-login-code-invalid');
  assert.equal(wrongCode.remainingAttempts, 2);
  assert.match(wrongCode.message, /인증 앱 코드/);

  api.on('POST', SESSIONS, () => problem(401, 'admin-login-step-invalid'));
  const oldStep = await submitTotp({ loginStep: STEP, code: '123456' });
  assert.equal(oldStep.kind, 'fail');
  assert.equal(oldStep.state, '로그인', 'loginStep이 만료됐으면 1단계로 돌린다');

  api.on('POST', SESSIONS, () => problem(423, 'admin-account-locked', { lock: 'TIMED', retryAfterSeconds: 900 }));
  const timed = await submitPassword({ email: EMAIL, password: 'nope' });
  assert.equal(timed.kind, 'fail');
  assert.equal(timed.state, '반복 실패·시간 잠금');
  assert.equal(timed.lock, 'TIMED');
  assert.equal(timed.retryAfterSeconds, 900);
  assert.match(timed.message, /이 브라우저/);

  // 남은 시간이 없으면 계정 잠금이다(ADR-0571). 링크로 풀라고 안내한다
  api.on('POST', SESSIONS, () => problem(423, 'admin-account-locked', { lock: 'TIMED' }));
  const account = await submitPassword({ email: EMAIL, password: 'nope' });
  assert.equal(account.retryAfterSeconds, undefined);
  assert.match(account.message, /계정이 잠겼습니다.*넣어야 풀립니다/);

  api.on('POST', SESSIONS, () => problem(423, 'admin-account-locked', { lock: 'PROTECT' }));
  const protect = await submitPassword({ email: EMAIL, password: 'nope' });
  assert.equal(protect.kind, 'fail');
  assert.equal(protect.state, '보호 잠금');
  assert.equal(protect.lock, 'PROTECT');
  assert.match(protect.message, /재초대/);

  api.on('POST', SESSIONS, () => problem(429, 'admin-login-busy', { retryAfterSeconds: 1 }));
  const busy = await submitPassword({ email: EMAIL, password: 'nope' });
  assert.equal(busy.kind, 'fail');
  assert.equal(busy.state, '로그인');
  assert.equal(busy.status, 429);
  assert.equal(busy.type, 'admin-login-busy');
  assert.equal(busy.retryAfterSeconds, 1);
  assert.match(busy.message, /처리 중/);

  api.on('POST', SESSIONS, () => problem(428, 'human-check-required'));
  const human = await submitPassword({ email: EMAIL, password: 'nope' });
  assert.equal(human.kind, 'fail');
  assert.equal(human.status, 428);
  assert.match(human.message, /사람 확인/);
});

test('SCR-028 ④ 네트워크 실패는 세션을 저장하지 않고 화면을 옮기지 않는다', async () => {
  globalThis.fetch = async () => {
    throw new TypeError('fetch failed');
  };
  const failed = await submitPassword({ email: EMAIL, password: 'nope' });
  assert.equal(failed.kind, 'fail');
  assert.equal(failed.status, 0);
  assert.equal(failed.type, 'network');
  assert.equal(failed.state, '로그인');
  assert.match(failed.message, /서버에 닿지 못했습니다/);

  const stored = [];
  const moved = [];
  const out = await completeLogin({ loginStep: STEP, code: '123456', email: EMAIL }, { setSession: (s) => stored.push(s), navigate: (p) => moved.push(p) });
  assert.equal(out.kind, 'fail');
  assert.equal(out.state, 'TOTP 단계');
  assert.equal(out.status, 0);
  assert.deepEqual(stored, [], '끊긴 로그인은 세션을 바꾸지 않는다');
  assert.deepEqual(moved, [], '이동하지 않는다');
});

test('SCR-028 ②-2 세션이 없거나(401) 관제 역할이 아니면 저장·이동 없이 잠금/역할 없음으로 돌린다', async () => {
  const api = fakeRest();
  api.install();
  api.on('POST', SESSIONS, () => json(200, { next: 'DONE' }));

  api.on('GET', ME, () => problem(401, 'unauthorized'));
  const ended = await completeLogin({ loginStep: STEP, code: '123456', email: EMAIL }, { setSession: () => undefined, navigate: () => undefined });
  assert.equal(ended.kind, 'fail');
  assert.equal(ended.state, '유휴 만료');

  api.on('GET', ME, () => json(200, { adminAccountId: 'acc-2', role: 'partner_admin', displayName: '파트너', designations: [] }));
  const moved = [];
  const noRole = await completeLogin({ loginStep: STEP, code: '123456', email: EMAIL }, { setSession: () => undefined, navigate: (p) => moved.push(p) });
  assert.equal(noRole.kind, 'fail');
  assert.equal(noRole.state, '역할 없음');
  assert.match(noRole.message, /관제 역할이 없습니다/);
  assert.deepEqual(moved, [], '역할이 없으면 대시보드로 보내지 않는다');
});

test('SCR-028 ③-2 계약 밖 상태(403)는 서버 원문 없이 일반 실패 문구로 둔다', async () => {
  const api = fakeRest();
  api.install();
  api.on('POST', SESSIONS, () => problem(403, 'origin-not-allowed'));
  const out = await submitPassword({ email: EMAIL, password: 'nope' });
  assert.equal(out.kind, 'fail');
  assert.equal(out.status, 403);
  assert.equal(out.state, '로그인');
  assert.equal(out.message, LOGIN_MESSAGES.unexpected);
});

test('SCR-028 ②-4 비밀번호를 바꿔야 하는 세션이면 오류로 막지 않고 콘솔로 보낸다(셸이 바꾸기 카드를 보인다, ADR-0605)', async () => {
  const { openPasswordGate } = await import('../../../shared/api/password-gate.ts');
  const api = fakeRest();
  api.install();
  api.on('POST', SESSIONS, () => json(200, { next: 'DONE' }));
  api.on('GET', ME, () => problem(403, 'password-change-required'));
  const stored = [];
  const moved = [];
  const out = await completeLogin({ loginStep: STEP, code: '123456', email: EMAIL }, { setSession: (s) => stored.push(s), navigate: (p) => moved.push(p) });
  openPasswordGate();
  assert.deepEqual(out, { kind: 'done' });
  assert.deepEqual(moved, ['/dashboard']);
  assert.deepEqual(stored, [null], '앞 사람의 이름이 남지 않는다');
});
