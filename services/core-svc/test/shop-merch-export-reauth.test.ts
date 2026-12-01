// 배송 명단 내려받기 재인증(JwksMerchExportReauth) 시험. 예매자 명단 재인증과 같은 실제 JWKS·서명 경로를 쓴다.
import { createSign, generateKeyPairSync, type KeyObject, randomUUID } from 'node:crypto';
import { fakeClock } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { JwksMerchExportReauth } from '../src/modules/shop/index.js';

const ISS = 'https://identity.peaket.test';
const ACCOUNT = randomUUID();
const clock = fakeClock({ now: Date.parse('2026-11-15T00:00:00Z') });
const nowS = () => Math.floor(clock.now() / 1000);

interface Key {
  kid: string;
  priv: KeyObject;
  pub: Record<string, unknown>;
}
function key(kid: string): Key {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  return { kid, priv: privateKey, pub: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'ES256', use: 'sig' } };
}
const b64 = (v: string | Buffer): string => Buffer.from(v).toString('base64url');
const sign = (k: Key, o: { sub?: string; act?: string; exp?: number; factors?: string[] } = {}) => {
  const header = b64(JSON.stringify({ alg: 'ES256', typ: 'reauth+jwt', kid: k.kid }));
  const payload = b64(
    JSON.stringify({
      iss: ISS,
      sub: o.sub ?? ACCOUNT,
      aud: 'partner',
      iat: nowS(),
      exp: o.exp ?? nowS() + 300,
      sid: 's-1',
      jti: randomUUID(),
      act: o.act ?? 'BOOKER_EXPORT',
      factors: o.factors ?? ['password', 'totp', 'passkey'],
    }),
  );
  const signature = createSign('SHA256').update(`${header}.${payload}`).sign({ key: k.priv, dsaEncoding: 'ieee-p1363' });
  return `${header}.${payload}.${b64(signature)}`;
};

const admin = key('admin-1');
const rec = new JwksMerchExportReauth({
  jwksUrl: `${ISS}/internal/jwks/admin.json`,
  issuer: ISS,
  clock,
  fetch: (async () => new Response(JSON.stringify({ keys: [admin.pub] }), { status: 200, headers: { 'content-type': 'application/json' } })) as typeof fetch,
});
const ask = (token: string | undefined, accountId = ACCOUNT) => rec.verify(token, { accountId, sessionId: 's-1', promoterId: randomUUID() });

describe('배송 명단 재인증', () => {
  test('BOOKER_EXPORT·패스키·같은 계정이면 통과하고, 없거나 틀리면 403이다', async () => {
    expect(await ask(await sign(admin))).toBe(true);
    expect(await ask(undefined)).toBe(false);
    expect(await ask(await sign(admin, { sub: randomUUID() }))).toBe(false); // 다른 계정
    expect(await ask(await sign(admin, { act: 'FAN_HIGH_RISK' }))).toBe(false); // 다른 작업
    expect(await ask(await sign(admin, { factors: ['password', 'totp'] }))).toBe(false); // 패스키 없음
    expect(await ask(await sign(admin, { exp: nowS() - 1 }))).toBe(false); // 만료
  });
});
