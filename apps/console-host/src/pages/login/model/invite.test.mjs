// SCR-028 초대 수락·잠금 해제 모델 시험(d5 §7.1, openapi /v1/ops/auth/invitation-*·unlocks·unlock-links, POL-020).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('../../dashboard/ui/board.test.resolve.mjs', import.meta.url);
const { inviteProblem, passwordIssue, setupKeyOf, stageOf } = await import('./invite.ts');
const { stripHash, tokenOfHash } = await import('./link-token.ts');
const { unlockLinkProblem, unlockProblem } = await import('./unlock.ts');
const { serializeRegistration, toCreationOptions } = await import('../../../features/admin-reauth/passkey-registration.ts');

const TOKEN = 'A'.repeat(43);

test('B-T36 링크 토큰은 43자 꼴만 받고, 주소에서 조각을 지우되 경로와 질의는 남긴다', () => {
  assert.equal(tokenOfHash(`#token=${TOKEN}`), TOKEN);
  for (const bad of ['', '#', '#token=', '#token=short', `#token=${TOKEN}!`, `#other=${TOKEN}`]) assert.equal(tokenOfHash(bad), null, bad);
  const calls = [];
  const w = { location: { hash: `#token=${TOKEN}`, pathname: '/invite', search: '?theme=light' }, history: { state: { k: 1 }, replaceState: (...a) => calls.push(a) } };
  stripHash(w);
  assert.deepEqual(calls, [[{ k: 1 }, '', '/invite?theme=light']]);
  stripHash({ ...w, location: { ...w.location, hash: '' } });
  assert.equal(calls.length, 1);
});

test('B-T36 비밀번호는 15자 이상이고 두 번 같은 값이어야 한다', () => {
  assert.match(passwordIssue('짧은비밀번호', '짧은비밀번호'), /15자 이상/);
  assert.equal(passwordIssue('correct horse battery', 'correct horse battery'), null);
  assert.match(passwordIssue('correct horse battery', 'correct horse batterx'), /서로 다릅니다/);
  assert.match(passwordIssue('a'.repeat(257), 'a'.repeat(257)), /256자/);
});

test('B-T36 설정 키는 otpauth 주소의 secret만 꺼내고 다른 주소면 보이지 않는다', () => {
  assert.equal(setupKeyOf('otpauth://totp/PEAKET:a%40b?secret=jbswy3dpehpk3pxp&issuer=PEAKET'), 'JBSWY3DPEHPK3PXP');
  assert.equal(setupKeyOf('https://evil.test/?secret=JBSWY3DP'), null);
  assert.equal(setupKeyOf('otpauth://totp/x?secret=not base32!'), null);
  assert.equal(stageOf('PASSKEY'), 'PASSKEY');
  assert.equal(stageOf('ELSE'), null);
});

test('B-T36 실패는 처음부터 다시 할 것과 그 자리에서 다시 할 것을 가른다', () => {
  assert.equal(inviteProblem({ status: 410, type: 'invitation-invalid' }).ended, true);
  assert.equal(inviteProblem({ status: 410, type: 'invitation-step-invalid' }).ended, true);
  assert.equal(inviteProblem({ status: 410, type: 'passkey-registration-invalid' }).ended, false);
  assert.match(inviteProblem({ status: 422, type: 'password-rejected', extensions: { reason: 'BREACHED' } }).text, /유출된 적이 있는 비밀번호/);
  assert.match(inviteProblem({ status: 422, type: 'reauth-code-invalid', extensions: { remainingAttempts: 2 } }).text, /2번 더/);
  assert.match(inviteProblem(Object.assign(new Error('x'), { name: 'NotAllowedError' })).text, /마치지 못했습니다/);
  // 서버 원문은 싣지 않는다
  assert.doesNotMatch(inviteProblem({ status: 500, title: '원문 7f3a', detail: '원문 7f3a' }).text, /7f3a/);
});

test('B-T36 잠금 해제 실패는 남은 횟수·끝난 링크·보호 잠금을 가른다', () => {
  assert.deepEqual(unlockProblem({ status: 422, extensions: { remainingAttempts: 2 } }), { kind: 'code', text: '코드가 맞지 않습니다. 이 링크로 2번 더 시도할 수 있습니다' });
  assert.equal(unlockProblem({ status: 410 }).kind, 'ended');
  assert.match(unlockProblem({ status: 423 }).text, /재초대/);
  const at = Date.parse('2026-12-22T11:00:00.000Z');
  assert.match(unlockLinkProblem({ status: 429, type: 'unlock-link-resend-limit', retryAfter: '1860' }, at), /1시간에 3번까지[\s\S]*20:31 KST/);
});

test('B-T36 패스키 등록 옵션은 이진 값을 바이트로 바꾸고 기기 확인을 꼭 받으며, 결과는 계약의 칸만 싣는다', () => {
  const o = toCreationOptions({ rp: { id: 'console.test', name: 'PEAKET' }, user: { id: 'AQID', name: 'a', displayName: 'A' }, challenge: 'BAUG', pubKeyCredParams: [{ type: 'public-key', alg: -7 }], excludeCredentials: [{ id: 'Bwg' }], authenticatorSelection: { residentKey: 'required', userVerification: 'preferred' } });
  assert.deepEqual([...o.challenge], [4, 5, 6]);
  assert.deepEqual([...o.user.id], [1, 2, 3]);
  assert.deepEqual([...o.excludeCredentials[0].id], [7, 8]);
  assert.equal(o.authenticatorSelection.userVerification, 'required');
  const buf = (...b) => Uint8Array.from(b).buffer;
  const json = serializeRegistration({ id: 'Bwg', rawId: buf(7, 8), authenticatorAttachment: 'platform', response: { clientDataJSON: buf(1), attestationObject: buf(2), getTransports: () => ['internal'] } });
  assert.deepEqual(json, { id: 'Bwg', rawId: 'Bwg', type: 'public-key', authenticatorAttachment: 'platform', clientExtensionResults: {}, response: { clientDataJSON: 'AQ', attestationObject: 'Ag', transports: ['internal'] } });
});
