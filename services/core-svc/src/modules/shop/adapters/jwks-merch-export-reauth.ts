// 배송 명단 내려받기의 파트너 재인증 확인(openapi createPartnerMerchDeliveryExport 403 reauth-required, POL-020·023, FR-064).
// export 모듈 JwksBookersReauth와 같은 규칙이다: identity 관리 키 묶음(GET /internal/jwks/admin.json)으로 act BOOKER_EXPORT,
// aud partner, sid 같은 토큰을 보고 패스키 요소(factors에 passkey)까지 있을 때만 통과한다. jti가 있으면 1회만 쓴다.
// 확인기·키 묶음 장애는 ReauthUnavailable(503 reauth-unavailable)로 옮긴다.
import { createExternalHttpClient, type Clock, type ReauthJtiStore, systemClock, TokenKeysUnavailable, TokenRejected, TokenVerifier, type TokenVerifierOptions } from '@peaket/platform';
import type { MerchPartnerExportReauth } from '../domain/merch-partner-ports.js';
import { ReauthUnavailable } from '../domain/merch-ports.js';

/** 공개키 묶음 읽기 한 번의 시간 상한 5,000ms(예매자 명단 재인증과 같다) */
const JWKS_TIMEOUT_MS = 5_000;

export class JwksMerchExportReauth implements MerchPartnerExportReauth {
  readonly #verifier: TokenVerifier;
  readonly #jti: ReauthJtiStore | undefined;
  readonly #clock: Clock;

  constructor(o: { jwksUrl: string; issuer: string; jti?: ReauthJtiStore; clock?: Clock; fetch?: typeof fetch }) {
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

  async verify(token: string | undefined, o: { accountId: string; sessionId: string; promoterId: string }): Promise<boolean> {
    if (token === undefined || token.trim() === '') return false;
    let verified: Awaited<ReturnType<TokenVerifier['verifyReauth']>>;
    try {
      verified = await this.#verifier.verifyReauth(token, { keySet: 'admin', audience: 'partner', sessionId: o.sessionId, act: 'BOOKER_EXPORT' });
    } catch (e) {
      if (e instanceof TokenRejected) return false;
      if (e instanceof TokenKeysUnavailable) throw new ReauthUnavailable('identity 관리 공개키 묶음을 받지 못해 배송 명단 재인증을 확인하지 못했다', { cause: e });
      return false;
    }
    if (verified.accountId !== o.accountId) return false;
    if (!(verified.factors ?? []).includes('passkey')) return false;
    if (this.#jti !== undefined) {
      try {
        return await this.#jti.claim(verified.jti, verified.expiresAt, this.#clock.now());
      } catch (e) {
        throw new ReauthUnavailable('재인증 jti 저장소를 쓸 수 없어 배송 명단 재인증을 확인하지 못했다', { cause: e });
      }
    }
    return true;
  }
}
