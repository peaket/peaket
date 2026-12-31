// 데모 재생기(demo/runner.mjs)와 로컬 흐름 시험(flows/)이 함께 쓰는 서명 셋: 패스키 답(WebAuthn), 스캐너 기기 증명(DPoP), 기기 키.
// 브라우저와 스캐너 앱이 만드는 것과 같은 값을 node:crypto로 만든다. 열쇠는 부르는 쪽이 메모리에서 넘긴다.
import { createHash, createPrivateKey, generateKeyPairSync, randomUUID, sign as signBytes } from 'node:crypto';

const b64u = (b) => Buffer.from(b).toString('base64url');

/**
 * 시드 패스키로 WebAuthn assertion 하나. simple-webauthn의 verifyAuthenticationResponse가 보는 것을 그대로 만든다:
 * clientDataJSON(type webauthn.get, challenge, origin), authenticatorData(rpIdHash·UP|UV·서명 횟수), ES256 서명(DER).
 * signCount가 0이면 서버가 횟수를 보지 않는다. 앞서 0보다 큰 값을 쓴 패스키는 그보다 큰 값을 줘야 한다
 */
export function webauthnAssertion(passkey, publicKey, origin, signCount = 0) {
  const challenge = String(publicKey?.challenge ?? '');
  if (!challenge) throw new Error('패스키 챌린지가 없다');
  origin = origin ?? `https://${passkey.rpId}`;
  const clientDataJSON = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge, origin, crossOrigin: false }), 'utf8');
  const count = Buffer.alloc(4);
  count.writeUInt32BE(signCount);
  const authenticatorData = Buffer.concat([
    createHash('sha256').update(passkey.rpId, 'utf8').digest(),
    Buffer.from([0x05]), // UP(0x01) | UV(0x04)
    count,
  ]);
  const clientHash = createHash('sha256').update(clientDataJSON).digest();
  // WebAuthn(ES256)의 서명은 ASN.1 DER이다(@simplewebauthn/server의 unwrapEC2Signature). JWS(DPoP)의 raw R||S와 다르다
  const signature = signBytes('sha256', Buffer.concat([authenticatorData, clientHash]), {
    key: createPrivateKey({ key: Buffer.from(passkey.privateKey, 'base64'), format: 'der', type: 'pkcs8' }),
  });
  return {
    id: passkey.credentialId,
    rawId: passkey.credentialId,
    type: 'public-key',
    clientExtensionResults: {},
    response: {
      clientDataJSON: b64u(clientDataJSON),
      authenticatorData: b64u(authenticatorData),
      signature: b64u(signature),
      ...(passkey.userHandle ? { userHandle: passkey.userHandle } : {}),
    },
  };
}

/** 새 스캐너 기기 키. jkt는 RFC 7638 SHA-256(공개 JWK의 crv·kty·x·y)이다 */
export function newDeviceKey() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const { x, y } = publicKey.export({ format: 'jwk' });
  const jkt = b64u(createHash('sha256').update(JSON.stringify({ crv: 'P-256', kty: 'EC', x, y })).digest());
  return { privateKeyPkcs8: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'), jwk: { kty: 'EC', crv: 'P-256', x, y }, jkt };
}

/** DPoP 증명 하나(RFC 9449). 서명은 ES256 raw(R||S)이고 jose가 검증하는 꼴과 같다 */
export function dpopProof(key, method, url, accessToken) {
  const header = { typ: 'dpop+jwt', alg: 'ES256', jwk: key.jwk };
  const payload = {
    jti: randomUUID(),
    htm: String(method).toUpperCase(),
    htu: url,
    iat: Math.floor(Date.now() / 1000),
    ...(accessToken ? { ath: b64u(createHash('sha256').update(accessToken).digest()) } : {}),
  };
  const signingInput = `${b64u(Buffer.from(JSON.stringify(header)))}.${b64u(Buffer.from(JSON.stringify(payload)))}`;
  const signature = signBytes('sha256', Buffer.from(signingInput), {
    key: createPrivateKey({ key: Buffer.from(key.privateKeyPkcs8, 'base64'), format: 'der', type: 'pkcs8' }),
    dsaEncoding: 'ieee-p1363',
  });
  return `${signingInput}.${b64u(signature)}`;
}
