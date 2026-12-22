// 브라우저의 패스키 창(navigator.credentials)의 대역(시험 전용, 계획 FEAT-partner-account-security-2026-12-23 §5).
// 제품 코드가 instanceof로 확인하는 두 형과, 창이 돌려주는 값·던지는 오류만 흉내 낸다. 값의 변환은 제품 코드가 그대로 한다.
const NAMES = ['navigator', 'PublicKeyCredential', 'AuthenticatorAssertionResponse', 'AuthenticatorAttestationResponse'];
const bytes = (...n) => Uint8Array.from(n).buffer;

class PublicKeyCredential {
  constructor(id, response) {
    Object.assign(this, { id, rawId: bytes(5), type: 'public-key', authenticatorAttachment: 'platform', response });
  }
}
class AuthenticatorAssertionResponse {
  constructor() {
    Object.assign(this, { clientDataJSON: bytes(1), authenticatorData: bytes(2), signature: bytes(3), userHandle: null });
  }
}
class AuthenticatorAttestationResponse {
  constructor() {
    Object.assign(this, { clientDataJSON: bytes(1), attestationObject: bytes(2) });
  }
  getTransports() {
    return ['internal'];
  }
}
/** 브라우저가 던지는 오류 */
export const windowError = (name) => new DOMException('패스키 창', name);

/** opened에는 창이 열린 차례('get'·'create')가 쌓인다. create·get을 오류로 바꾸면 그 오류를 던진다. supported가 거짓이면 패스키가 없는 브라우저다 */
export function passkeyWindow(t, { supported = true } = {}) {
  const w = { opened: [], options: [], create: null, get: null };
  const show = (kind, credential) => async ({ publicKey }) => {
    w.opened.push(kind);
    w.options.push(publicKey);
    if (w[kind] instanceof Error) throw w[kind];
    return credential();
  };
  const credentials = { get: show('get', () => new PublicKeyCredential('BQ', new AuthenticatorAssertionResponse())), create: show('create', () => new PublicKeyCredential('BQ', new AuthenticatorAttestationResponse())) };
  const values = supported ? { navigator: { credentials }, PublicKeyCredential, AuthenticatorAssertionResponse, AuthenticatorAttestationResponse } : { navigator: {}, PublicKeyCredential: undefined };
  const before = NAMES.map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
  for (const [k, value] of Object.entries(values)) Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
  t.after(() => {
    for (const [k, d] of before) if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k];
  });
  return w;
}
