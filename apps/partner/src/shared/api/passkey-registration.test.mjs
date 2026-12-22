// SCR-020 ④ 패스키 등록 값 변환(openapi WebAuthnCreationOptions·WebAuthnAttestation, POL-020, ADR-0206).
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { createPasskey, PasskeyCreateError, serializeRegistration, toCreationOptions } from './passkey-registration.ts';
import { bytesToBase64url } from './reauth.ts';

const bytes = (...n) => Uint8Array.from(n);
const listed = (v) => [...new Uint8Array(v)];

/** identity-svc simple-webauthn.ts의 creationOptions가 내는 모양 */
const OPTIONS = {
  rp: { id: 'partner.peaket.example', name: 'PEAKET' },
  user: { id: bytesToBase64url(bytes(1, 2, 3)), name: 'op@stella.example', displayName: '파트너 담당자' },
  challenge: bytesToBase64url(bytes(9, 8, 7)),
  pubKeyCredParams: [{ alg: -8, type: 'public-key' }, { alg: -7, type: 'public-key' }, { alg: -257, type: 'public-key' }],
  timeout: 300_000,
  attestation: 'none',
  excludeCredentials: [{ id: bytesToBase64url(bytes(5)), type: 'public-key', transports: ['internal'] }],
  authenticatorSelection: { residentKey: 'preferred', userVerification: 'required', requireResidentKey: false },
};

function credentialOf({ transports, attachment = 'platform' } = {}) {
  return {
    id: 'BQ',
    rawId: bytes(5).buffer,
    type: 'public-key',
    authenticatorAttachment: attachment,
    toJSON: () => ({ extra: '확장 프로그램이 더한 칸' }),
    response: { clientDataJSON: bytes(1).buffer, attestationObject: bytes(2).buffer, ...(transports ? { getTransports: () => transports } : {}) },
  };
}

const original = Object.getOwnPropertyDescriptor(navigator, 'credentials');
const withCreate = (create) => Object.defineProperty(navigator, 'credentials', { value: { create }, configurable: true });
afterEach(() => {
  if (original) Object.defineProperty(navigator, 'credentials', original);
  else delete navigator.credentials;
});

test('SCR-020 ④ 서버의 등록 옵션을 브라우저 옵션으로 바꾸고 사용자 확인은 늘 필수로 한다', () => {
  const o = toCreationOptions({ ...OPTIONS, authenticatorSelection: { residentKey: 'preferred', userVerification: 'discouraged' } });
  assert.deepEqual(o.rp, { id: 'partner.peaket.example', name: 'PEAKET' });
  assert.deepEqual(listed(o.user.id), [1, 2, 3]);
  assert.deepEqual(listed(o.challenge), [9, 8, 7]);
  assert.deepEqual(o.pubKeyCredParams.map((p) => p.alg), [-8, -7, -257]);
  assert.deepEqual(o.excludeCredentials.map((c) => [listed(c.id), c.transports]), [[[5], ['internal']]]);
  assert.deepEqual(o.authenticatorSelection, { residentKey: 'preferred', userVerification: 'required' });
  assert.equal(o.timeout, 300_000);
});

test('SCR-020 ④ 챌린지·사용자 ID·서명 방식이 없는 옵션으로는 패스키 창을 열지 않는다', () => {
  for (const missing of [{ challenge: undefined }, { user: { name: 'x' } }, { pubKeyCredParams: [] }]) assert.throws(() => toCreationOptions({ ...OPTIONS, ...missing }), TypeError);
});

test('SCR-020 ④ 만든 자격은 계약에 있는 칸만 보내고, 계약 꼴이 아닌 전송 방식은 거른다', () => {
  assert.deepEqual(serializeRegistration(credentialOf({ transports: ['internal', 'hybrid', 'Bad Name', 'x'.repeat(33)] })), {
    id: 'BQ',
    rawId: 'BQ',
    type: 'public-key',
    authenticatorAttachment: 'platform',
    clientExtensionResults: {},
    response: { clientDataJSON: 'AQ', attestationObject: 'Ag', transports: ['internal', 'hybrid'] },
  });
  // 옛 브라우저: getTransports·authenticatorAttachment가 없다
  assert.deepEqual(Object.keys(serializeRegistration(credentialOf({ attachment: null }))), ['id', 'rawId', 'type', 'clientExtensionResults', 'response']);
});

test('SCR-020 ④ 패스키 창의 오류 이름을 화면 갈래로 바꾸고, 모르는 오류는 그대로 올린다', async () => {
  for (const [name, reason] of [
    ['NotAllowedError', 'cancelled'],
    ['InvalidStateError', 'registered'],
    ['NotSupportedError', 'unsupported'],
    ['SecurityError', 'wrong-address'],
  ]) {
    withCreate(() => Promise.reject(new DOMException('x', name)));
    await assert.rejects(createPasskey(OPTIONS), (e) => e instanceof PasskeyCreateError && e.reason === reason, name);
  }
  withCreate(() => Promise.reject(new DOMException('x', 'DataError')));
  await assert.rejects(createPasskey(OPTIONS), { name: 'DataError' });
});

test('SCR-020 ④ 패스키를 지원하지 않는 브라우저는 unsupported다', async () => {
  Object.defineProperty(navigator, 'credentials', { value: undefined, configurable: true });
  await assert.rejects(createPasskey(OPTIONS), (e) => e instanceof PasskeyCreateError && e.reason === 'unsupported');
});
