// SCR-020 파트너 로그인 실제 연결 시험(openapi POST /v1/partner/auth/sessions, identity §6, d5 §6.1).
// ① 1단계 성공 → TOTP 단계 ② TOTP 성공 → /events ③ 401·423·429 매핑 ④ 네트워크 실패를 본다.
// 화면 부품은 React 없이, model/login-live.ts의 순수 함수에 통로(createSession)를 바꿔 끼워 시험한다.
// 실행: pnpm --filter @peaket/partner test
import { register } from 'node:module';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { PARTNER_API_SOURCE } from '../../../shared/lib/test-partner-api-source.mjs';

register('../../../shared/lib/test-ts-resolve.mjs', import.meta.url);

const {
  loginDestination,
  loginFailureOf,
  loginFailureText,
  loginModeOf,
  loginRetryable,
  loginViewStateOf,
  lockedMinutesOf,
  lockedTitleOf,
  loginCodeValid,
  recoveryCodeValid,
  remainingAttemptsText,
  submitCode,
  submitPassword,
  totpCodeValid,
} = await import('./login-live.ts');

/** 서버 Problem 모양(application/problem+json → ApiError.extensions). 확장 칸은 본문에 최상위로 온다 */
const problem = (status, type, extensions = {}) => ({ status, type: `https://peaket.example/problems/${type}`, extensions });

/** 응답 하나 또는 던질 오류(Problem·TypeError·TimeoutError)로 통로를 만든다. calls에 보낸 본문을 남긴다 */
function transportOf(answer, calls = []) {
  return {
    calls,
    createSession: async (body) => {
      calls.push(body);
      if (typeof answer !== 'object' || answer === null || !('next' in answer)) throw answer;
      return answer;
    },
  };
}

test('SCR-020 ?state=가 없을 때만 실제 로그인, 있으면 퍼블리싱 보드를 고른다', () => {
  assert.equal(loginModeOf(undefined), 'live');
  assert.equal(loginModeOf({}), 'live');
  assert.equal(loginModeOf({ state: undefined }), 'live');
  assert.equal(loginModeOf({ state: '로그인 1단계' }), 'preview');
  assert.equal(loginModeOf({ state: '시간 잠금' }), 'preview');
});

test('① 1단계가 통과하면 loginStep을 받아 TOTP 단계로 가고, 1단계에서는 쿠키·토큰을 다루지 않는다', async () => {
  const loginStep = 'a'.repeat(43);
  const transport = transportOf({ next: 'TOTP', loginStep, expiresInSeconds: 300 });
  const result = await submitPassword(transport, { email: 'ops@example.com', password: 'correct horse battery staple' });
  assert.deepEqual(result, { kind: 'totp', loginStep, expiresInSeconds: 300 });
  assert.deepEqual(transport.calls, [{ email: 'ops@example.com', password: 'correct horse battery staple' }]);
  // 본문에 사람 확인 토큰을 지어내지 않는다(없으면 서버가 필요할 때 428로 알린다)
  assert.equal('humanCheckToken' in transport.calls[0], false);
});

test('② TOTP가 맞으면 DONE이고 파트너 홈(/events)으로 간다', async () => {
  const transport = transportOf({ next: 'DONE' });
  const result = await submitCode(transport, { loginStep: 'b'.repeat(43), code: '123456' });
  assert.deepEqual(result, { kind: 'done' });
  assert.deepEqual(transport.calls, [{ loginStep: 'b'.repeat(43), code: '123456' }]);
  assert.equal(loginDestination(), '/events');
  assert.equal(loginDestination('/events/0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e01/seatmap?role=member'), '/events/0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e01/seatmap?role=member');
  for (const bad of ['https://evil.example/events', '//evil.example/events', '/\\evil.example', 'javascript:alert(1)', '/login?next=/events', '']) {
    assert.equal(loginDestination(bad), '/events', `${bad}는 홈으로`);
  }
  assert.equal(totpCodeValid('123456'), true);
  assert.equal(totpCodeValid('12345'), false);
  assert.equal(totpCodeValid('12a456'), false);
});

test('F-07-13 T2-② 복구 코드 모드는 16자 Crockford 코드를 받고 6자리 TOTP와 구분한다', async () => {
  // 붙임표·빈칸·소문자·헷갈리는 글자(O→0, I/L→1)를 서버와 같은 규칙으로 받는다
  assert.equal(recoveryCodeValid('ABCD-EFGH-JKMN-PQRS'), true);
  assert.equal(recoveryCodeValid('abcd efgh jkmn pqrs'), true);
  assert.equal(recoveryCodeValid('O123-I456-7890-ABCD'), true);
  assert.equal(recoveryCodeValid('ABCD-EFGH-JKMN-PQR'), false);
  assert.equal(recoveryCodeValid('123456'), false);
  assert.equal(totpCodeValid('ABCD-EFGH-JKMN-PQRS'), false);
  assert.equal(loginCodeValid('123456', 'totp'), true);
  assert.equal(loginCodeValid('ABCD-EFGH-JKMN-PQRS', 'totp'), false);
  assert.equal(loginCodeValid('123456', 'recovery'), false);
  assert.equal(loginCodeValid('ABCD-EFGH-JKMN-PQRS', 'recovery'), true);
  // 같은 401 코드 오류도 복구 코드 단계에서는 그 이름으로 안내한다
  const codeFailure = { kind: 'code', remainingAttempts: 2 };
  assert.match(loginFailureText(codeFailure), /인증 앱 코드/);
  assert.match(loginFailureText(codeFailure, 'recovery'), /복구 코드/);

  // 복구 코드는 화면이 바꾸지 않고 서버 본문 code에만 싣는다(서버가 정규화한다)
  const transport = transportOf({ next: 'DONE' });
  assert.deepEqual(await submitCode(transport, { loginStep: 'c'.repeat(43), code: 'ABCD-EFGH-JKMN-PQRS' }), { kind: 'done' });
  assert.deepEqual(transport.calls, [{ loginStep: 'c'.repeat(43), code: 'ABCD-EFGH-JKMN-PQRS' }]);
});

test('③ 401 admin-login-failed는 남은 시도와 사람 확인 여부로 실패·반복 실패에 모인다', async () => {
  const failed = await submitPassword(
    transportOf(problem(401, 'admin-login-failed', { remainingAttempts: 4, humanCheckRequired: false })),
    { email: 'ops@example.com', password: 'wrong' },
  );
  assert.equal(failed.kind, 'failed');
  assert.deepEqual(failed.failure, { kind: 'credentials', remainingAttempts: 4, humanCheckRequired: false });
  assert.equal(loginViewStateOf(failed.failure), '실패');
  assert.match(loginFailureText(failed.failure), /이메일이나 비밀번호가 맞지 않습니다/);
  assert.equal(remainingAttemptsText(4), '남은 시도 4회');

  const repeated = await submitPassword(
    transportOf(problem(401, 'admin-login-failed', { remainingAttempts: 2, humanCheckRequired: true })),
    { email: 'ops@example.com', password: 'wrong' },
  );
  assert.equal(repeated.kind, 'failed');
  assert.equal(loginViewStateOf(repeated.failure), '반복 실패');
});

test('③ 401 2단계 오류는 코드 오류·단계 만료로 갈라진다', () => {
  const code = loginFailureOf(problem(401, 'admin-login-code-invalid', { remainingAttempts: 2 }));
  assert.deepEqual(code, { kind: 'code', remainingAttempts: 2 });
  assert.match(loginFailureText(code), /2회/);
  assert.equal(loginViewStateOf(code), null);

  const step = loginFailureOf(problem(401, 'admin-login-step-invalid'));
  assert.deepEqual(step, { kind: 'step-expired' });
  assert.match(loginFailureText(step), /처음부터 다시 로그인/);
});

test('③ 423 admin-account-locked는 시간 잠금·보호 잠금으로 갈라지고 보호 잠금은 재초대만 안내한다', async () => {
  const timed = loginFailureOf(problem(423, 'admin-account-locked', { lock: 'TIMED', retryAfterSeconds: 900 }));
  assert.deepEqual(timed, { kind: 'locked', lock: 'TIMED', retryAfterSeconds: 900 });
  assert.equal(loginViewStateOf(timed), '시간 잠금');
  assert.equal(lockedMinutesOf(timed), 15);
  assert.match(lockedTitleOf(timed), /이 브라우저에서는 15분 뒤에/);
  assert.match(loginFailureText(timed), /다른 브라우저/);
  assert.match(loginFailureText({ kind: 'locked', lock: 'TIMED', retryAfterSeconds: null }), /업무 이메일로 보낸 링크/);
  // Retry-After/retryAfterSeconds가 없으면 없는 시간을 지어내지 않는다
  assert.equal(lockedMinutesOf({ kind: 'locked', lock: 'TIMED', retryAfterSeconds: null }), null);
  assert.equal(lockedTitleOf({ kind: 'locked', lock: 'TIMED', retryAfterSeconds: null }), '계정이 잠겼습니다.');

  const protect = await submitPassword(
    transportOf(problem(423, 'admin-account-locked', { lock: 'PROTECT' })),
    { email: 'ops@example.com', password: 'wrong' },
  );
  assert.equal(protect.kind, 'failed');
  assert.equal(loginViewStateOf(protect.failure), '보호 잠금');
  assert.match(loginFailureText(protect.failure), /재초대/);
  // 원인(2단계 실패 수 등)은 화면 문구에 싣지 않는다
  assert.doesNotMatch(loginFailureText(protect.failure), /실패 수|2단계/);
});

test('③ 429 admin-login-busy는 잠금이 아니라 잠시 뒤 다시 시도(재시도 가능)이다', () => {
  const busy = loginFailureOf(problem(429, 'admin-login-busy', { retryAfterSeconds: 1 }));
  assert.deepEqual(busy, { kind: 'busy', retryAfterSeconds: 1 });
  assert.equal(loginViewStateOf(busy), null);
  assert.equal(loginRetryable(busy), true);
  assert.match(loginFailureText(busy), /1초 뒤 다시 시도/);
});

test('④ 네트워크 실패는 잠금·자격 증명 실패로 오해하지 않고 다시 시도로 안내한다', async () => {
  const result = await submitPassword(transportOf(new TypeError('Failed to fetch')), {
    email: 'ops@example.com',
    password: 'correct horse battery staple',
  });
  assert.equal(result.kind, 'failed');
  assert.deepEqual(result.failure, { kind: 'network' });
  assert.equal(loginViewStateOf(result.failure), null);
  assert.equal(loginRetryable(result.failure), true);
  assert.match(loginFailureText(result.failure), /서버에 연결하지 못했습니다/);
});

test('④ 요청 한도 초과(TimeoutError)는 서버 미응답으로 안내하고 다시 시도할 수 있다', () => {
  const timeout = loginFailureOf(new DOMException('시간 초과', 'TimeoutError'));
  assert.deepEqual(timeout, { kind: 'unavailable', retryAfterSeconds: null });
  assert.equal(loginRetryable(timeout), true);
  assert.match(loginFailureText(timeout), /서버가 응답하지 못했습니다/);
});

test('③ 428 사람 확인·400 본문·503 저장소 장애를 계약 이름으로만 가른다', () => {
  assert.deepEqual(loginFailureOf(problem(428, 'human-check-required')), { kind: 'human-check' });
  assert.equal(loginViewStateOf(loginFailureOf(problem(428, 'human-check-required'))), '반복 실패');
  assert.deepEqual(loginFailureOf(problem(400, 'invalid-body')), { kind: 'invalid' });
  assert.deepEqual(loginFailureOf(problem(503, 'admin-login-unavailable', { retryAfterSeconds: 5 })), {
    kind: 'unavailable',
    retryAfterSeconds: 5,
  });
  assert.equal(loginRetryable(loginFailureOf(problem(503, 'admin-login-unavailable'))), true);
  assert.deepEqual(loginFailureOf(problem(401, 'unknown-problem')), { kind: 'unknown', status: 401 });
});

test('배선: LoginPage는 ?state=가 없을 때 LoginLive를, 있을 때 기존 보드와 상태 고르기를 유지한다', () => {
  const page = readFileSync(new URL('../ui/LoginPage.tsx', import.meta.url), 'utf8');
  assert.match(page, /loginModeOf/);
  assert.match(page, /LoginLive/);
  assert.match(page, /PreviewStateSwitcher/, '?state= 퍼블리싱 보드를 지우면 안 된다');
  assert.match(page, /LoginCard/);
});

test('배선: LoginLive는 실제 생성 클라이언트를 쓰고, 연타를 막고, 성공하면 /events로 이동하며 목업 값을 두지 않는다', () => {
  const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
  const steps = ['../ui/LoginPasswordStep.tsx', '../ui/LoginCodeStep.tsx'].map(read);
  const live = [read('../ui/LoginLive.tsx'), ...steps, ...['../ui/LoginLocked.tsx', '../ui/LoginStepFrame.tsx', '../api/login.ts'].map(read)].join('\n');
  assert.match(live, /^'use client';/);
  assert.match(live, /createPartnerLoginSession/);
  assert.match(live, /router\.replace\(loginDestination\(next\)\)/);
  for (const step of steps) {
    assert.match(step, /inFlight\.current\) return/);
    assert.match(step, /disabled=\{busy\}/);
    assert.match(step, /aria-busy=\{busy \|\| undefined\}/);
  }
  assert.equal(/ops@stella\.example|0000000000000000/.test(live), false, '목업 이메일·비밀번호를 남기면 안 된다');
  // F-07-13 T2: d5 §6.1의 '복구 코드로 로그인'을 실제 2단계에 잇는다(코드는 서버 본문 code 하나)
  assert.match(live, /codeMode/);
  assert.match(live, /복구 코드로 로그인/);
  assert.match(live, /loginCodeValid\(/);
  assert.match(live, /s2-recovery/);
  const api = PARTNER_API_SOURCE;
  assert.match(api, /export async function createPartnerLoginSession/);
  assert.match(api, /OPERATIONS\.createPartnerAuthSession/);
  assert.match(api, /body, signal/);
  // 토큰·비밀번호·코드를 주소에 싣지 않는다(본문만)
  for (const name of ['login', 'invitation']) {
    const src = readFileSync(new URL(`../../../shared/api/partner/${name}.ts`, import.meta.url), 'utf8');
    assert.match(src, /timeoutMs/);
    assert.doesNotMatch(src, /query:|params:/, name);
  }
});

test('계약 대조: 화면이 읽는 오류 이름이 openapi에 있다(없는 이름을 지어내지 않는다)', () => {
  const openapi = readFileSync(new URL('../../../../../../docs/api/openapi.yaml', import.meta.url), 'utf8');
  for (const name of [
    'admin-login-failed',
    'admin-login-code-invalid',
    'admin-login-step-invalid',
    'admin-account-locked',
    'human-check-required',
    'admin-login-busy',
    'human-check-unavailable',
    'admin-login-unavailable',
  ]) {
    assert.ok(openapi.includes(name), `openapi에 ${name} 오류 이름이 없다`);
  }
});
