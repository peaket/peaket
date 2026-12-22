// SCR-020 ④ 파트너 초대 수락의 실제 호출 차례와 실패 갈래(openapi /v1/partner/auth/invitation-*, identity §6, d5 §6.1 ④, POL-020).
// 화면 부품 없이 model/invite-live.ts에 통로(InviteTransport)를 바꿔 끼운다. 통로의 답은 계약과 identity-svc 초대 수락 경로의 모양이고,
// 실제 요청 주소·본문은 shared/api/partner-invitation.test.mjs가 본다.
import { register } from 'node:module';
import assert from 'node:assert/strict';
import { test } from 'node:test';

register('../../../shared/lib/test-ts-resolve.mjs', import.meta.url);

const m = await import('./invite-live.ts');
const { PasskeyCreateError } = await import('../../../shared/api/passkey-registration.ts');

const TOKEN = 'T'.repeat(43);
const STEP = 'S'.repeat(43);
const REGISTRATION = 'R'.repeat(43);
const SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
const CODES = ['0123-4567-89AB-CDEF', 'GHJK-MNPQ-RSTV-WXYZ'];
const CREDENTIAL = { id: 'cred', rawId: 'cred', type: 'public-key', clientExtensionResults: {}, response: { clientDataJSON: 'YQ', attestationObject: 'Yg' } };
const QR = { size: 1, cells: [true] };

/** 서버 Problem 모양(ApiError) */
const problem = (status, type, extensions = {}) => ({ status, type, extensions });
const timeout = () => new DOMException('시간 초과', 'TimeoutError');

const acceptance = (over = {}) => ({
  acceptanceStep: STEP,
  expiresInSeconds: 1800,
  emailMasked: 'op***@stella.example',
  displayName: '파트너 담당자',
  role: 'partner_admin',
  promoterName: null,
  passkeyRequired: true,
  next: 'PASSWORD',
  ...over,
});

/** 부른 차례와 값을 남기는 통로. over의 값이 함수면 그 함수로 답한다 */
function transportOf(over = {}) {
  const calls = [];
  const answers = {
    start: acceptance(),
    setPassword: { next: 'TOTP' },
    beginTotp: { otpauthUri: `otpauth://totp/PEAKET%3Aop%40stella.example?secret=${SECRET}&issuer=PEAKET` },
    confirmTotp: { recoveryCodes: CODES, next: 'PASSKEY' },
    beginPasskey: { registrationId: REGISTRATION, publicKey: { challenge: 'Y2g' }, expiresInSeconds: 300 },
    finishPasskey: { passkeyId: 'p1' },
    complete: undefined,
    ...over,
  };
  const transport = Object.fromEntries(
    Object.entries(answers).map(([name, answer]) => [
      name,
      async (...args) => {
        calls.push([name, ...args]);
        return typeof answer === 'function' ? answer(...args) : answer;
      },
    ]),
  );
  return { transport, calls };
}
const rejecting = (e) => () => Promise.reject(e);

test('SCR-020 ④ 초대 확인 → 비밀번호 → 인증 앱 → 패스키 → 활성화를 서버의 next대로 차례로 부른다', async () => {
  const { transport, calls } = transportOf();
  const started = await m.startInvite(transport, TOKEN);
  assert.deepEqual(started, {
    kind: 'started',
    stage: 'PASSWORD',
    invitee: { acceptanceStep: STEP, emailMasked: 'op***@stella.example', roleLabel: '파트너 관리자', promoterName: null, passkeyRequired: true },
  });
  assert.deepEqual(await m.submitInvitePassword(transport, STEP, 'correct horse battery'), { kind: 'next', stage: 'TOTP' });
  assert.deepEqual(await m.beginInviteTotp(transport, STEP, async () => QR), { kind: 'setup', setupKey: SECRET, qr: QR });
  assert.deepEqual(await m.confirmInviteTotp(transport, STEP, '123456'), { kind: 'confirmed', stage: 'PASSKEY', recoveryCodes: CODES });
  assert.deepEqual(await m.registerInvitePasskey(transport, STEP, async () => CREDENTIAL), { kind: 'next', stage: 'COMPLETE' });
  assert.deepEqual(await m.completeInvite(transport, STEP, false), { kind: 'done' });
  assert.deepEqual(calls, [
    ['start', TOKEN],
    ['setPassword', STEP, 'correct horse battery'],
    ['beginTotp', STEP],
    ['confirmTotp', STEP, '123456'],
    ['beginPasskey', STEP],
    ['finishPasskey', STEP, REGISTRATION, CREDENTIAL],
    ['complete', STEP],
  ]);
});

test('SCR-020 ④ 패스키를 건너뛸 수 있는지는 역할 이름이 아니라 서버의 passkeyRequired를 따른다', async () => {
  const requiredOf = async (over) => (await m.startInvite(transportOf({ start: acceptance(over) }).transport, TOKEN)).invitee.passkeyRequired;
  assert.equal(await requiredOf({ role: 'partner_member', passkeyRequired: false }), false);
  assert.equal(await requiredOf({ role: 'partner_member', passkeyRequired: true }), true);
  assert.equal(await requiredOf({ role: 'partner_admin', passkeyRequired: false }), false);
  assert.equal(await requiredOf({ passkeyRequired: undefined }), true, '값이 빠지면 필수로 본다');
});

test('SCR-020 ④ 만료·이미 쓴 초대(410 invitation-invalid)는 운영자에게 다시 요청하게 하고 다시 시작을 권하지 않는다', async () => {
  const r = await m.startInvite(transportOf({ start: rejecting(problem(410, 'invitation-invalid')) }).transport, TOKEN);
  assert.deepEqual(r, { kind: 'failed', failure: { kind: 'link-dead' } });
  const end = m.inviteEndOf(r.failure);
  assert.equal(end.title, '초대가 만료되었습니다. 운영자에게 다시 요청하세요');
  assert.match(end.body, /24시간 동안 한 번/);
  assert.match(end.body, /이미 계정을 만들었으면 로그인/);
  assert.equal(end.canRestart, false);
});

test('SCR-020 ④ 단계가 끝났거나(410) 차례가 어긋나면(409) 같은 링크로 처음부터 다시 하게 한다', async () => {
  for (const [e, reason] of [
    [problem(410, 'invitation-step-invalid'), 'step-ended'],
    [problem(409, 'invitation-step-out-of-order'), 'out-of-order'],
  ]) {
    const r = await m.submitInvitePassword(transportOf({ setPassword: rejecting(e) }).transport, STEP, 'correct horse battery');
    assert.deepEqual(r.failure, { kind: 'restart', reason });
    assert.equal(m.inviteEndOf(r.failure).canRestart, true);
  }
});

test('SCR-020 ④ 틀린 인증 앱 코드(422)는 남은 횟수를 보이고, 0번이면 코드를 더 받지 않고 처음부터 다시 한다', async () => {
  const confirm = async (remainingAttempts) =>
    (await m.confirmInviteTotp(transportOf({ confirmTotp: rejecting(problem(422, 'reauth-code-invalid', { remainingAttempts })) }).transport, STEP, '000000')).failure;
  const wrong = await confirm(4);
  assert.deepEqual(wrong, { kind: 'code', remainingAttempts: 4 });
  assert.equal(m.inviteFailureText(wrong, 'TOTP'), '코드가 맞지 않습니다. 4번 더 시도할 수 있습니다');
  assert.equal(m.inviteEndOf(wrong), null);
  assert.deepEqual(await confirm(0), { kind: 'restart', reason: 'code-attempts' });
  // 서버가 횟수를 주지 않으면 숫자를 지어내지 않는다
  assert.doesNotMatch(m.inviteFailureText(await confirm(undefined), 'TOTP'), /\d번/);
});

test('SCR-020 ④ 서버 장애(503)·시간 초과·연결 실패는 그 단계에 머물러 다시 시도하게 하고, 비밀번호 단계는 정본 문구를 쓴다', async () => {
  const unavailable = m.inviteFailureOf(problem(503, 'admin-login-unavailable'));
  assert.deepEqual(unavailable, { kind: 'unavailable' });
  assert.deepEqual(m.inviteFailureOf(timeout()), { kind: 'unavailable' });
  assert.equal(m.inviteFailureText(unavailable, 'PASSWORD'), '지금은 비밀번호를 확인할 수 없습니다. 잠시 뒤 다시 시도해 주세요');
  assert.equal(m.inviteFailureText(unavailable, 'TOTP'), '서버가 응답하지 못했습니다. 잠시 뒤 다시 시도해 주세요');
  const network = m.inviteFailureOf(new TypeError('Failed to fetch'));
  assert.equal(m.inviteFailureText(network, 'TOTP'), '서버에 연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요');
  assert.deepEqual(m.inviteFailureOf(problem(429, 'admin-login-busy')), { kind: 'busy' });
  for (const f of [unavailable, network]) assert.equal(m.inviteEndOf(f), null);
});

test('SCR-020 ④ 비밀번호 거절 이유는 정본의 문구로 보이고 서버 글(title·advice)은 싣지 않는다', () => {
  const textOf = (reason) => m.inviteFailureText(m.inviteFailureOf({ ...problem(422, 'password-rejected', { reason, advice: '서버 글' }), title: '서버 제목' }), 'PASSWORD');
  assert.equal(textOf('COMMON'), '너무 흔한 비밀번호입니다');
  assert.equal(textOf('BREACHED'), '유출된 적이 있는 비밀번호입니다');
  assert.equal(textOf('CONTEXT'), '서비스·회사·계정 이름에 숫자나 기호만 붙인 비밀번호는 쓸 수 없습니다');
  assert.equal(textOf('TOO_SHORT'), '15자 이상이어야 합니다');
  assert.equal(textOf('NEW_REASON'), '쓸 수 없는 비밀번호입니다');
});

test('SCR-020 ④ 비밀번호는 보내기 전에 NFC 글자 수 15~256자와 다시 입력한 값만 본다', () => {
  const ok = 'correct horse b';
  assert.equal(ok.length, 15);
  assert.equal(m.passwordIssue(ok, ok), null);
  assert.equal(m.passwordIssue(ok.slice(1), ok.slice(1)), '15자 이상이어야 합니다');
  // 자모로 풀린 한글 7글자는 길이가 15를 넘어도 서버가 7자로 센다
  const decomposed = '비밀번호입니다'.normalize('NFD');
  assert.ok(decomposed.length >= 15);
  assert.equal(m.passwordIssue(decomposed, decomposed), '15자 이상이어야 합니다');
  assert.equal(m.passwordIssue('a'.repeat(256), 'a'.repeat(256)), null);
  assert.match(m.passwordIssue('a'.repeat(257), 'a'.repeat(257)), /너무 깁니다/);
  assert.equal(m.passwordIssue(ok, `${ok}!`), '두 비밀번호가 서로 다릅니다');
});

test('SCR-020 ④ 인증 앱 코드는 띄어 쓴 6자리까지 받는다', () => {
  assert.equal(m.setupCodeOf('123456'), '123456');
  assert.equal(m.setupCodeOf(' 123 456'), '123456');
  for (const bad of ['', '12345', '1234567', '12345a']) assert.equal(m.setupCodeOf(bad), null, bad);
});

test('SCR-020 ④ QR을 그리지 못해도 설정 키로 이어 가고, 설정 키를 읽지 못하면 등록 화면을 열지 않는다', async () => {
  assert.deepEqual(await m.beginInviteTotp(transportOf().transport, STEP, async () => null), { kind: 'setup', setupKey: SECRET, qr: null });
  const broken = transportOf({ beginTotp: { otpauthUri: 'not a uri' } }).transport;
  assert.deepEqual(await m.beginInviteTotp(broken, STEP, async () => QR), { kind: 'failed', failure: { kind: 'unknown' } });
});

test('SCR-020 ④ 복구 코드 없이 온 확인 답은 활성화로 잇지 않고 처음부터 다시 받게 한다', async () => {
  const r = await m.confirmInviteTotp(transportOf({ confirmTotp: { recoveryCodes: [], next: 'PASSKEY' } }).transport, STEP, '123456');
  assert.equal(r.failure.kind, 'restart');
});

test('SCR-020 ④ 패스키 창을 닫으면 그 단계에 머물고 서버에 마치기를 보내지 않는다', async () => {
  const { transport, calls } = transportOf();
  const r = await m.registerInvitePasskey(transport, STEP, rejecting(new PasskeyCreateError('cancelled')));
  assert.deepEqual(r.failure, { kind: 'passkey', reason: 'cancelled' });
  assert.match(m.inviteFailureText(r.failure, 'PASSKEY'), /다시 눌러 주세요/);
  assert.deepEqual(calls.map(([name]) => name), ['beginPasskey']);
});

test('SCR-020 ④ 이번 진행에서 이미 등록한 기기면 다시 등록하지 않고 다음 단계로 간다', async () => {
  const { transport, calls } = transportOf();
  assert.deepEqual(await m.registerInvitePasskey(transport, STEP, rejecting(new PasskeyCreateError('registered'))), { kind: 'next', stage: 'COMPLETE' });
  assert.deepEqual(calls.map(([name]) => name), ['beginPasskey']);
});

test('SCR-020 ④ 패스키 등록 시간이 지나거나(410) 거절되면(422) 처음부터가 아니라 그 단계에서 다시 한다', async () => {
  for (const [e, reason] of [
    [problem(410, 'passkey-registration-invalid'), 'timed-out'],
    [problem(422, 'passkey-attestation-invalid'), 'rejected'],
    [problem(409, 'passkey-exists'), 'exists'],
  ]) {
    const r = await m.registerInvitePasskey(transportOf({ finishPasskey: rejecting(e) }).transport, STEP, async () => CREDENTIAL);
    assert.deepEqual(r.failure, { kind: 'passkey', reason });
    assert.equal(m.inviteEndOf(r.failure), null);
  }
});

test('SCR-020 ④ 활성화가 패스키 없음(409)으로 막히면 처음부터가 아니라 패스키 단계로 돌아갈 갈래를 준다', async () => {
  const r = await m.completeInvite(transportOf({ complete: rejecting(problem(409, 'passkey-not-registered')) }).transport, STEP, false);
  assert.deepEqual(r.failure, { kind: 'passkey-required' });
  assert.equal(m.inviteEndOf(r.failure), null);
});

test('SCR-020 ④ 활성화 답을 잃은 뒤 단계가 사라졌으면 이미 활성화됐을 수 있다고 알리고, 답을 잃은 적이 없으면 처음부터 다시 한다', async () => {
  const gone = transportOf({ complete: rejecting(problem(410, 'invitation-step-invalid')) }).transport;
  const lost = await m.completeInvite(gone, STEP, true);
  assert.deepEqual(lost.failure, { kind: 'maybe-active' });
  assert.match(m.inviteEndOf(lost.failure).body, /먼저 로그인해 보고/);
  assert.deepEqual((await m.completeInvite(gone, STEP, false)).failure, { kind: 'restart', reason: 'step-ended' });
  for (const e of [new TypeError('Failed to fetch'), timeout(), problem(503, 'admin-login-unavailable')]) assert.equal(m.activationAnswerLost(m.inviteFailureOf(e)), true);
  assert.equal(m.activationAnswerLost(m.inviteFailureOf(problem(409, 'passkey-not-registered'))), false);
});

test('SCR-020 ④ 단계 막대의 이름과 차례는 정본 네 단계다', () => {
  assert.deepEqual(m.INVITE_STEPS.map((s) => s.label), ['비밀번호 만들기', '인증 앱 등록', '패스키 등록', '복구 코드 보관']);
  assert.deepEqual(m.INVITE_STEPS.map((s) => m.inviteStepNumber(s.stage)), [1, 2, 3, 4]);
});
