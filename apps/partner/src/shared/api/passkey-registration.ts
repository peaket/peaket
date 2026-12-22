// 파트너 패스키 등록(openapi WebAuthnCreationOptions·WebAuthnAttestation, POL-020, ADR-0206).
// 서버가 준 등록 옵션(JSON)을 브라우저 옵션으로 바꾸고, 브라우저가 만든 자격을 서버 본문으로 바꾼다.
// 브라우저의 JSON 편의 함수(parseCreationOptionsFromJSON·toJSON)는 쓰지 않는다: iOS Safari 16.4에 없고(BCP 8.1.7),
// 비밀번호 관리자 확장이 바꿔 끼운 toJSON이 계약에 없는 칸을 더하면 서버가 400으로 거절한다.
import type { AdminPasskeyRegistration, WebAuthnAttestation } from '@peaket/api-client/model';
import { base64urlToBytes, bytesToBase64url } from './reauth.ts';

export type PasskeyCreationOptions = AdminPasskeyRegistration['publicKey'];

/** 패스키 창에서 난 실패. 서버 오류(ApiError)와 섞이지 않게 따로 둔다 */
export type PasskeyFailureReason =
  /** 사용자가 창을 닫았거나 시간이 지났다 */
  | 'cancelled'
  /** 이 기기의 패스키가 서버의 '이미 등록한 것' 목록에 있다 */
  | 'registered'
  /** 브라우저나 기기가 패스키·사용자 확인을 지원하지 않는다 */
  | 'unsupported'
  /** 화면 주소가 패스키를 쓰기로 한 주소(RP ID)가 아니다 */
  | 'wrong-address';

export class PasskeyCreateError extends Error {
  readonly reason: PasskeyFailureReason;
  constructor(reason: PasskeyFailureReason) {
    super(`passkey-${reason}`);
    this.name = 'PasskeyCreateError';
    this.reason = reason;
  }
}

/** 브라우저가 던진 오류 이름 → 화면 갈래. 패스키 창의 오류가 아니면 null */
export function passkeyFailureReasonOf(e: unknown): PasskeyFailureReason | null {
  const name = typeof e === 'object' && e !== null ? (e as { name?: unknown }).name : undefined;
  switch (name) {
    case 'NotAllowedError':
    case 'AbortError':
      return 'cancelled';
    case 'InvalidStateError':
      return 'registered';
    case 'NotSupportedError':
    case 'ConstraintError':
      return 'unsupported';
    case 'SecurityError':
      return 'wrong-address';
    default:
      return null;
  }
}

export function toCreationOptions(o: PasskeyCreationOptions): PublicKeyCredentialCreationOptions {
  if (!o.challenge || !o.user?.id || !o.pubKeyCredParams?.length) throw new TypeError('패스키 등록 옵션에 필요한 값이 없습니다');
  return {
    rp: { ...(o.rp?.id ? { id: o.rp.id } : {}), name: o.rp?.name ?? 'PEAKET' },
    user: { id: base64urlToBytes(o.user.id) as BufferSource, name: o.user.name ?? '', displayName: o.user.displayName ?? '' },
    challenge: base64urlToBytes(o.challenge) as BufferSource,
    pubKeyCredParams: o.pubKeyCredParams.filter((p): p is { type?: string; alg: number } => typeof p.alg === 'number').map((p) => ({ type: 'public-key' as const, alg: p.alg })),
    ...(o.timeout ? { timeout: o.timeout } : {}),
    excludeCredentials: (o.excludeCredentials ?? [])
      .filter((c): c is typeof c & { id: string } => typeof c.id === 'string')
      .map((c) => ({ id: base64urlToBytes(c.id) as BufferSource, type: 'public-key' as const, ...(c.transports ? { transports: c.transports as AuthenticatorTransport[] } : {}) })),
    authenticatorSelection: {
      residentKey: (o.authenticatorSelection?.residentKey ?? 'preferred') as ResidentKeyRequirement,
      // 지문·얼굴·PIN 확인 없이 만든 패스키는 위험 작업의 재인증에 쓸 수 없다(identity §6 'MFA' 행)
      userVerification: 'required',
    },
    attestation: (o.attestation ?? 'none') as AttestationConveyancePreference,
  };
}

/** 계약이 받는 전송 방식 꼴(openapi WebAuthnAttestation.response.transports). 새 이름이 와도 요청 전체가 400이 되지 않게 거른다 */
const TRANSPORT = /^[a-z-]{1,32}$/;
const TRANSPORTS_MAX = 8;

export function serializeRegistration(credential: Credential): WebAuthnAttestation {
  const c = credential as PublicKeyCredential;
  const response = c.response as AuthenticatorAttestationResponse;
  const transports = typeof response.getTransports === 'function' ? response.getTransports().filter((t) => TRANSPORT.test(t)).slice(0, TRANSPORTS_MAX) : [];
  return {
    id: c.id,
    rawId: bytesToBase64url(new Uint8Array(c.rawId)),
    type: 'public-key',
    ...(c.authenticatorAttachment ? { authenticatorAttachment: c.authenticatorAttachment } : {}),
    clientExtensionResults: {},
    response: {
      clientDataJSON: bytesToBase64url(new Uint8Array(response.clientDataJSON)),
      attestationObject: bytesToBase64url(new Uint8Array(response.attestationObject)),
      ...(transports.length > 0 ? { transports } : {}),
    },
  };
}

/** 브라우저의 패스키 창을 띄워 새 패스키를 만든다. 창에서 난 실패는 PasskeyCreateError로 올린다 */
export async function createPasskey(options: PasskeyCreationOptions): Promise<WebAuthnAttestation> {
  if (typeof navigator === 'undefined' || !navigator.credentials?.create) throw new PasskeyCreateError('unsupported');
  let credential: Credential | null;
  try {
    credential = await navigator.credentials.create({ publicKey: toCreationOptions(options) });
  } catch (e) {
    const reason = passkeyFailureReasonOf(e);
    if (reason) throw new PasskeyCreateError(reason);
    throw e;
  }
  if (!credential) throw new PasskeyCreateError('cancelled');
  return serializeRegistration(credential);
}
