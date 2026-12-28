// 구매 세션의 요청 서명(ADR-0225, docs/frontend.md §5.3). HTTP도 MSW도 모른다.
// 스냅샷에서 받은 클라이언트 임시 공개키로 요청 인증 키를 합의해 서명을 실제로 확인한다: 브라우저의 서명기가 서버와 같은 식을 쓰는지 화면 흐름에서 본다
import { createHash, createHmac, createPrivateKey, createPublicKey, diffieHellman, hkdfSync, timingSafeEqual } from 'node:crypto';

/** RFC 7515 부록 A.3의 공개된 시험 키다(운영·CI에서 쓰지 않는다) */
const SERVER_KEY = createPrivateKey({
  key: { kty: 'EC', crv: 'P-256', x: 'f83OJ3D2xF1Bg8vub9tLe1gHMzV76e8Tus9uPHvRVEU', y: 'x_FEzRu9m36HLN_tue659LNpXW6pCyStikYjKIWI5a0', d: 'jpsQnnGQmL-YBIffH1136cspYG6-0iY7X1fCE9-E9LI' },
  format: 'jwk',
});
const KEY_INFO = 'PEAKET-purchase-v1';
const P256_POINT_BYTES = 65;

export type SignedRequest = { token: string | null; seq: number; mac: string; method: string; pathAndQuery: string; body: Uint8Array };
export type SignatureFailure = 'purchase-session-ended' | 'purchase-signature-invalid' | 'purchase-seq-reused';
export type PurchaseSessions = ReturnType<typeof createPurchaseSessions>;

export function createPurchaseSessions() {
  /** 입장 토큰 → 브라우저 임시 공개키와 마지막 일련번호 */
  const sessions = new Map<string, { clientKey: string; seq: number }>();

  return {
    /** 입장 토큰을 처음 쓰는 요청에는 임시 공개키가 있어야 한다. 없으면 false */
    open(token: string, clientKey: string | null | undefined) {
      if (sessions.has(token)) return true;
      if (!clientKey) return false;
      sessions.set(token, { clientKey, seq: 0 });
      return true;
    },
    isOpen: (token: string | null) => token !== null && sessions.has(token),

    /** 서명과 일련번호를 확인한다. 맞으면 undefined */
    verify({ token, seq, mac, method, pathAndQuery, body }: SignedRequest): SignatureFailure | undefined {
      const session = token === null ? undefined : sessions.get(token);
      if (!token || !session) return 'purchase-session-ended';
      const key = requestKey(session.clientKey, admissionTokenId(token));
      if (!key || !Number.isSafeInteger(seq) || seq < 1) return 'purchase-signature-invalid';

      const bodyHash = createHash('sha256').update(body).digest('base64url');
      const expected = createHmac('sha256', key).update(`${method}\n${pathAndQuery}\n${seq}\n${bodyHash}`, 'utf8').digest();
      const received = Buffer.from(mac, 'base64url');
      if (received.length !== expected.length || !timingSafeEqual(received, expected)) return 'purchase-signature-invalid';
      if (seq <= session.seq) return 'purchase-seq-reused';
      session.seq = seq;
      return undefined;
    },
  };
}

/** 입장 토큰 본문의 jti(토큰의 서명은 보지 않는다) */
function admissionTokenId(token: string): string | undefined {
  try {
    return JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString()).jti;
  } catch {
    return undefined;
  }
}

/** 서버 개인키와 브라우저 임시 공개키로 합의한 뒤 jti를 salt로 HKDF-SHA256을 돌린 32바이트. 공개키가 P-256 비압축 점이 아니면 undefined */
function requestKey(clientKey: string, jti: string | undefined) {
  const point = Buffer.from(clientKey, 'base64url');
  if (!jti || point.length !== P256_POINT_BYTES) return undefined;
  const publicKey = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: point.subarray(1, 33).toString('base64url'), y: point.subarray(33).toString('base64url') }, format: 'jwk' });
  return Buffer.from(hkdfSync('sha256', diffieHellman({ privateKey: SERVER_KEY, publicKey }), jti, KEY_INFO, 32));
}
