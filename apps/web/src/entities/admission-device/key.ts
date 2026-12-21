// 브라우저 프로필 입장 기기 키 생성(ECDSA P-256, extractable=false). 서버에는 공개키만 보낸다.
import type { AdmissionDeviceKey } from './model.ts';

const ALGORITHM: EcKeyGenParams = { name: 'ECDSA', namedCurve: 'P-256' };

function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export function keyIdTextOfSpkiDigest(digest: Uint8Array): string {
  return bytesToBase64Url(digest.slice(0, 8));
}

/** 새 기기 키를 만든다. 개인키는 추출 불가(sign만), 공개키는 JWK로 내보낸다 */
export async function generateAdmissionDeviceKey(subtle: SubtleCrypto = globalThis.crypto.subtle): Promise<AdmissionDeviceKey> {
  const pair = (await subtle.generateKey(ALGORITHM, false, ['sign', 'verify'])) as CryptoKeyPair;
  const publicKeyJwk = await subtle.exportKey('jwk', pair.publicKey);
  delete publicKeyJwk.d;
  const spki = new Uint8Array(await subtle.exportKey('spki', pair.publicKey));
  const digest = new Uint8Array(await subtle.digest('SHA-256', spki));
  return {
    keyId: keyIdTextOfSpkiDigest(digest),
    privateKey: pair.privateKey,
    publicKeyJwk,
    createdAt: Date.now(),
  };
}

/** 계약이 받는 공개키 JWK 칸만 고른다(개인키 d 금지) */
export function contractPublicKeyJwk(jwk: JsonWebKey): Record<string, unknown> {
  const source = jwk as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of ['kty', 'crv', 'x', 'y', 'ext', 'key_ops', 'alg']) if (source[k] !== undefined) out[k] = source[k];
  return out;
}
