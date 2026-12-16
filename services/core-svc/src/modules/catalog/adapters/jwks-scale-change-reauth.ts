// 규모 올리기 간격 예외의 관제 재인증 확인(openapi createOpsEventScaleChange X-Reauth-Token, docs/security/authz-matrix.md §6).
// identity 관리 키 묶음(GET /internal/jwks/admin.json)으로 act OPS_COMMAND, aud ops, 같은 sid를 보고, 같은 계정이며
// 패스키 요소(factors에 passkey)까지 있을 때만 통과한다. jti는 한 번만 받는다. ops-svc 운영 명령 재인증과 같은 규칙이다.
import { type Clock, createExternalHttpClient, type ReauthJtiStore, systemClock, TokenRejected, TokenVerifier, type TokenVerifierOptions } from '@peaket/platform';
import type { ScaleChangeReauth } from '../domain/scale-change-reauth.js';

/** 공개키 묶음 읽기 한 번의 시간 상한 5,000ms(예매자 명단 재인증과 같다) */
const JWKS_TIMEOUT_MS = 5_000;

export class JwksScaleChangeReauth implements ScaleChangeReauth {
  readonly #verifier: TokenVerifier;
  readonly #jti: ReauthJtiStore;
  readonly #clock: Clock;

  constructor(o: { jwksUrl: string; issuer: string; jti: ReauthJtiStore; clock?: Clock; fetch?: typeof fetch }) {
    this.#jti = o.jti;
    this.#clock = o.clock ?? systemClock;
    const u = new URL(o.jwksUrl);
    const client = createExternalHttpClient({
      provider: 'identity-jwks',
      baseUrl: u.origin,
      timeoutCapMs: JWKS_TIMEOUT_MS,
      ...(o.clock ? { clock: o.clock } : {}),
      ...(o.fetch ? { fetch: o.fetch } : {}),
    });
    this.#verifier = new TokenVerifier({
      issuer: o.issuer,
      ...(o.clock ? { clock: o.clock } : {}),
      jwks: async () => (await (await client.request({ method: 'GET', path: u.pathname })).json()) as unknown as Awaited<ReturnType<TokenVerifierOptions['jwks']>>,
    });
  }

  async verify(token: string | undefined, o: { accountId: string; sessionId: string }): Promise<boolean> {
    if (token === undefined || token.trim() === '') return false;
    let verified: Awaited<ReturnType<TokenVerifier['verifyReauth']>>;
    try {
      verified = await this.#verifier.verifyReauth(token, { keySet: 'admin', audience: 'ops', sessionId: o.sessionId, act: 'OPS_COMMAND' });
    } catch (e) {
      // 토큰이 틀린 것만 거절이다. 공개키 묶음 장애(TokenKeysUnavailable)와 그 밖의 오류는 그대로 던진다
      if (e instanceof TokenRejected) return false;
      throw e;
    }
    if (verified.accountId !== o.accountId) return false;
    if (!(verified.factors ?? []).includes('passkey')) return false;
    return this.#jti.claim(verified.jti, verified.expiresAt, this.#clock.now());
  }
}

/** 공개키 묶음 주소가 없는 조립의 닫힌 대역. 어떤 토큰도 통과시키지 않는다(간격 예외만 403, 보통 올리기는 된다) */
export class UnwiredScaleChangeReauth implements ScaleChangeReauth {
  async verify(): Promise<boolean> {
    return false;
  }
}
