// 관제 패스키 등록(초대 수락 3단계, openapi WebAuthnCreationOptions·WebAuthnRegistrationCredential, POL-020).
// 서버가 준 PublicKeyCredentialCreationOptionsJSON을 브라우저 옵션으로 바꾸고, 만든 자격을 서버 본문(RegistrationResponseJSON)으로 돌려준다.
import { base64urlToBytes, bytesToBase64url } from './api';

export interface CreationOptionsJson {
  rp: { id?: string; name: string };
  user: { id: string; name: string; displayName: string };
  challenge: string;
  pubKeyCredParams: { type: string; alg: number }[];
  timeout?: number;
  excludeCredentials?: { id: string; type?: string; transports?: string[] }[];
  authenticatorSelection?: { residentKey?: string; userVerification?: string };
  attestation?: string;
}

export interface RegistrationCredentialJson {
  id: string;
  rawId: string;
  type: 'public-key';
  authenticatorAttachment?: string;
  clientExtensionResults: Record<string, unknown>;
  response: { clientDataJSON: string; attestationObject: string; transports?: string[] };
}

export function toCreationOptions(o: CreationOptionsJson): PublicKeyCredentialCreationOptions {
  return {
    rp: { ...(o.rp.id ? { id: o.rp.id } : {}), name: o.rp.name },
    user: { id: base64urlToBytes(o.user.id) as BufferSource, name: o.user.name, displayName: o.user.displayName },
    challenge: base64urlToBytes(o.challenge) as BufferSource,
    pubKeyCredParams: o.pubKeyCredParams.map((p) => ({ type: 'public-key' as const, alg: p.alg })),
    ...(o.timeout ? { timeout: o.timeout } : {}),
    excludeCredentials: (o.excludeCredentials ?? []).map((c) => ({
      id: base64urlToBytes(c.id) as BufferSource,
      type: 'public-key' as const,
      ...(c.transports ? { transports: c.transports as AuthenticatorTransport[] } : {}),
    })),
    authenticatorSelection: {
      residentKey: (o.authenticatorSelection?.residentKey ?? 'preferred') as ResidentKeyRequirement,
      // 생체·기기 잠금 확인 없이 만든 패스키는 위험 명령 확인에 쓸 수 없다
      userVerification: 'required',
    },
    attestation: (o.attestation ?? 'none') as AttestationConveyancePreference,
  };
}

export function serializeRegistration(credential: Credential): RegistrationCredentialJson {
  const c = credential as PublicKeyCredential;
  const response = c.response as AuthenticatorAttestationResponse;
  const transports = typeof response.getTransports === 'function' ? response.getTransports() : [];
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

/** 브라우저 패스키 창을 띄워 새 자격을 만든다. 사용자가 닫으면 NotAllowedError가 그대로 올라간다 */
export async function createPasskey(options: CreationOptionsJson): Promise<RegistrationCredentialJson> {
  if (typeof navigator === 'undefined' || !navigator.credentials?.create) throw new Error('passkey-unsupported');
  const credential = await navigator.credentials.create({ publicKey: toCreationOptions(options) });
  if (!credential) throw new Error('passkey-unsupported');
  return serializeRegistration(credential);
}
