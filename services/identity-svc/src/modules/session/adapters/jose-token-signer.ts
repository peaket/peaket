// 토큰 서명 어댑터(docs/features/identity.md §3·§7.1, ADR-0011·0050). 키는 키 셋 셋(TokenKeyRing)의 지금 키다.
// 팬 액세스 토큰과 팬 재인증 토큰은 팬 키 셋으로 서명한다. 관리·현장 스태프 토큰은 그 로그인 단계(wbs 3.5.1·5.5.x)가 이 서명기에 더한다.
import { randomUUID } from 'node:crypto';
import { SignJWT } from 'jose';
import type { SignedToken, TokenSigner } from '../domain/ports.js';
import { ACCESS_TOKEN_TTL_MS, FAN_REAUTH_OPS, reauthAccountKind, REAUTH_TOKEN_TTL_MS, type ReauthOperation } from '../domain/session.js';
import type { TokenKeyRing } from './token-keys.js';

export const TOKEN_ISSUER_ENV = 'PEAKET_TOKEN_ISSUER';

const seconds = (ms: number) => Math.floor(ms / 1000);
const HTTPS = /^https:\/\/[^\s/]+/;

export function tokenIssuerFromEnv(env: Record<string, string | undefined>): string {
  const issuer = env[TOKEN_ISSUER_ENV];
  if (!issuer) throw new Error(`${TOKEN_ISSUER_ENV}가 없다(토큰 발급자 iss, 운영 https://identity.peaket.example [가정])`);
  if (!HTTPS.test(issuer)) throw new Error('토큰 발급자(iss)는 https 주소다');
  return issuer;
}

export class JoseTokenSigner implements TokenSigner {
  readonly #keys: TokenKeyRing;
  readonly #issuer: string;

  constructor(keys: TokenKeyRing, issuer: string) {
    if (!HTTPS.test(issuer)) throw new Error('토큰 발급자(iss)는 https 주소다');
    this.#keys = keys;
    this.#issuer = issuer;
  }

  get issuer(): string {
    return this.#issuer;
  }

  async access(c: { accountId: string; sessionId: string; scopes?: string[]; pid?: string; pidPrev?: string }, now: number): Promise<SignedToken> {
    const { kid, key } = this.#keys.signingKey('fan');
    const exp = seconds(now + ACCESS_TOKEN_TTL_MS);
    // 역할·테넌트·지정은 싣지 않는다(ADR-0172). scope(ticket:buy)·pid·pid_prev는 본인확인을 마친 계정만(identity §3·§5)
    const claims: Record<string, string> = { sid: c.sessionId };
    if (c.scopes?.length) claims.scope = c.scopes.join(' ');
    if (c.pid) claims.pid = c.pid;
    if (c.pidPrev) claims.pid_prev = c.pidPrev;
    const token = await new SignJWT(claims)
      .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid })
      .setIssuer(this.#issuer)
      .setSubject(c.accountId)
      .setAudience('fan')
      .setIssuedAt(seconds(now))
      .setExpirationTime(exp)
      .setJti(randomUUID())
      .sign(key);
    return { token, expiresAt: exp * 1000 };
  }

  /** 현장 스태프 웹 세션: aud staff, 키 셋은 스캐너와 같은 staff 키를 쓰되 서명 검증은 aud로 가른다 */
  async staffAccess(c: { accountId: string; sessionId: string }, now: number): Promise<SignedToken> {
    const { kid, key } = this.#keys.signingKey('staff');
    const exp = seconds(now + ACCESS_TOKEN_TTL_MS);
    const token = await new SignJWT({ sid: c.sessionId })
      .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid })
      .setIssuer(this.#issuer)
      .setSubject(c.accountId)
      .setAudience('staff')
      .setIssuedAt(seconds(now))
      .setExpirationTime(exp)
      .setJti(randomUUID())
      .sign(key);
    return { token, expiresAt: exp * 1000 };
  }

  /** 팬 재인증 토큰: 받는 쪽 작업 op와 그 작업 묶음 act를 함께 싣는다(op 하나에 act 하나, ADR-0293 결정 1) */
  async reauth(c: { accountId: string; sessionId: string; provider: string; strength: string; operation: ReauthOperation }, now: number): Promise<SignedToken> {
    // 키 셋과 aud는 작업이 정한다: 스태프 전용 작업은 staff, 그 밖은 fan(ADR-0541)
    const kind = reauthAccountKind(c.operation);
    const { kid, key } = this.#keys.signingKey(kind);
    const exp = seconds(now + REAUTH_TOKEN_TTL_MS);
    const token = await new SignJWT({ sid: c.sessionId, op: c.operation, act: FAN_REAUTH_OPS[c.operation], provider: c.provider, strength: c.strength })
      .setProtectedHeader({ alg: 'ES256', typ: 'reauth+jwt', kid })
      .setIssuer(this.#issuer)
      .setSubject(c.accountId)
      .setAudience(kind)
      .setIssuedAt(seconds(now))
      .setExpirationTime(exp)
      .setJti(randomUUID())
      .sign(key);
    return { token, expiresAt: exp * 1000 };
  }

  /** 현장 스태프 토큰: 역할은 토큰에 싣지 않고(ADR-0172) 회차·세션·기기 키 지문만 묶는다. 만료는 역할 유효 끝이다 */
  async staff(c: { accountId: string; scannerSessionId: string; eventId: string; jkt: string; expiresAtMs: number }, now: number): Promise<SignedToken> {
    const { kid, key } = this.#keys.signingKey('staff');
    const exp = seconds(c.expiresAtMs);
    if (exp * 1000 <= now) throw new Error('현장 스태프 토큰 만료(역할 유효 끝)가 이미 지났다');
    const token = await new SignJWT({ sid: c.scannerSessionId, evt: c.eventId, cnf: { jkt: c.jkt } })
      .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid })
      .setIssuer(this.#issuer)
      .setSubject(c.accountId)
      .setAudience('scanner')
      .setIssuedAt(seconds(now))
      .setExpirationTime(exp)
      .setJti(randomUUID())
      .sign(key);
    return { token, expiresAt: exp * 1000 };
  }

  /** 미성년자 계약 취소 확인(F-06-3): 10분, aud identity-minor-contract. ci는 확인의 연계정보 HMAC(hex)이고 저장하지 않는다 */
  async minorContract(c: { accountId: string; birth?: string; ci: string }, now: number): Promise<SignedToken> {
    const { kid, key } = this.#keys.signingKey('fan');
    const exp = seconds(now + 10 * 60_000);
    const claims: Record<string, string> = { ci: c.ci };
    if (c.birth) claims.birth = c.birth;
    const token = await new SignJWT(claims)
      .setProtectedHeader({ alg: 'ES256', typ: 'minor+jwt', kid })
      .setIssuer(this.#issuer)
      .setSubject(c.accountId)
      .setAudience('identity-minor-contract')
      .setIssuedAt(seconds(now))
      .setExpirationTime(exp)
      .setJti(randomUUID())
      .sign(key);
    return { token, expiresAt: exp * 1000 };
  }
}
