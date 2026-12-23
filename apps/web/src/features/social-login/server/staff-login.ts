// 현장 스태프 전용 웹 로그인(스태프 호스트, ADR-0490). 팬 로그인과 OIDC 클라이언트·진행 쿠키·세션 쿠키·토큰 audience를 나눈다.
// 계정은 identity-svc에서 account.kind='staff'로 만들어지고, 연결 제안·가입 동의·계정 연결 흐름은 없다.
// 재인증은 스캐너 세션 끝내기 하나에만 쓴다(POST /staff/auth/reauth/{provider} → 제공자 → 콜백 → POST /staff/auth/reauth/token, ADR-0541).
import * as client from 'openid-client';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { allowsMockProviders, type SocialLoginConfig } from './config.ts';
import {
  clearStaffProgressCookie,
  clearStaffReauthCookie,
  clearStaffSessionCookies,
  cookieOf,
  STAFF_ACCESS_COOKIE,
  STAFF_PROGRESS_COOKIE,
  STAFF_REAUTH_COOKIE,
  PROGRESS_TTL_MS,
  REAUTH_RESULT_TTL_MS,
  staffProgressCookie,
  staffReauthCookie,
  staffSessionCookies,
} from './cookies.ts';
import { clientIpOf, IdentityClient, requestIdOf, STAFF_REAUTH_OP } from './identity-client.ts';
import { deriveLoginKeys, idempotencyKeyOf } from './keys.ts';
import { OidcProviders } from './oidc.ts';
import { createProviderGuard, tokenExchangeOnly, type ProviderGuardOptions } from './provider-guard.ts';
import { isProvider, type Provider } from './providers.ts';
import { REAUTH_PROBLEM, type ReauthResult, requestReauthToken } from './reauth-result.ts';
import { reauthPrompt } from './reauth-strength.ts';
import { safeReturnTo } from './return-to.ts';
import { seal, unseal } from './sealed.ts';

export interface StaffLoginDeps {
  now?: () => number;
  log?: (event: string, fields: Record<string, unknown>) => void;
  identity?: IdentityClient;
  providerGuard?: Partial<ProviderGuardOptions>;
}

interface StaffProgress {
  p: Provider;
  state: string;
  nonce: string;
  verifier: string;
  returnTo: string;
  deviceId?: string | null;
  /** 재인증이면 시작한 때의 스태프 세션과 시각. 없으면 로그인이다 */
  reauth?: { sessionId: string; accountId: string; startedAt: number };
}

export interface StaffLogin {
  start(req: Request, provider: string): Promise<Response>;
  callback(req: Request, provider: string): Promise<Response>;
  logout(req: Request): Promise<Response>;
  reauthStart(req: Request, provider: string): Promise<Response>;
  reauthToken(req: Request): Promise<Response>;
}

const NO_STORE = { 'cache-control': 'no-store' };
function respond(status: number, body: string | null, cookies: string[] = [], headers: Record<string, string> = {}): Response {
  const h = new Headers({ ...NO_STORE, ...(body === null ? {} : { 'content-type': 'text/plain; charset=utf-8' }), ...headers });
  for (const c of cookies) h.append('set-cookie', c);
  return new Response(body, { status, headers: h });
}
const redirect = (to: string, cookies: string[] = []) => respond(303, null, cookies, { location: to });

const problem = (p: { status: number; type: string; title: string }, cookies: string[]) => respond(p.status, JSON.stringify({ type: p.type, title: p.title }), cookies, { 'content-type': 'application/problem+json' });

async function formOf(req: Request): Promise<URLSearchParams> {
  const type = req.headers.get('content-type') ?? '';
  if (!type.toLowerCase().startsWith('application/x-www-form-urlencoded')) return new URLSearchParams();
  try {
    return new URLSearchParams(await req.text());
  } catch {
    return new URLSearchParams();
  }
}

export function createStaffLogin(config: SocialLoginConfig, deps: StaffLoginDeps = {}): StaffLogin {
  if (!config.staffOrigin) throw new Error('PEAKET_STAFF_WEB_ORIGIN이 있어야 스태프 로그인을 쓸 수 있다');
  const staffOrigin = new URL(config.staffOrigin).origin;
  const now = deps.now ?? Date.now;
  const log = deps.log ?? ((event, fields) => console.error(JSON.stringify({ event, ...fields })));
  const keys = deriveLoginKeys(config.secret);
  const previous = config.previousSecret ? deriveLoginKeys(config.previousSecret) : undefined;
  const progressKeys = [keys.progress, ...(previous ? [previous.progress] : [])];
  const reauthKeys = [keys.reauthResult, ...(previous ? [previous.reauthResult] : [])];
  const guard = createProviderGuard({ counts: tokenExchangeOnly, ...(config.oidcMaxConcurrent ? { maxConcurrent: config.oidcMaxConcurrent } : {}), ...deps.providerGuard });
  const oidc = new OidcProviders(config.providers, allowsMockProviders(config.env), guard);
  const identity = deps.identity ?? new IdentityClient(config.identityAddress);
  const staffKeys = config.staffJwksUrl ? createRemoteJWKSet(new URL(config.staffJwksUrl), { cacheMaxAge: 5 * 60_000, cooldownDuration: 30_000 }) : null;
  const callbackUrl = (p: Provider) => `${staffOrigin}/staff/auth/callback/${p}`;
  const sameOrigin = (req: Request) => {
    const o = req.headers.get('origin');
    return o === staffOrigin || (o === 'null' && req.headers.get('sec-fetch-site') === 'same-origin');
  };
  const loginFailed = (reason: string, cookies: string[] = []) => {
    log('staff-login.failed', { reason });
    return redirect('/staff/login?error=failed', cookies);
  };

  /** 스태프 액세스 토큰 쿠키의 계정·세션. 만료·서명·aud가 맞지 않으면 undefined */
  async function sessionOf(req: Request): Promise<{ accountId: string; sessionId: string } | undefined> {
    const raw = cookieOf(req, STAFF_ACCESS_COOKIE);
    if (!raw || !staffKeys) return undefined;
    try {
      const { payload } = await jwtVerify(raw, staffKeys, { issuer: config.tokenIssuer, audience: 'staff', typ: 'at+jwt', algorithms: ['ES256'], currentDate: new Date(now()) });
      return typeof payload.sub === 'string' && typeof payload.sid === 'string' ? { accountId: payload.sub, sessionId: payload.sid } : undefined;
    } catch {
      return undefined;
    }
  }
  const reauthDone = (prog: StaffProgress, r: ReauthResult) => redirect(prog.returnTo, [clearStaffProgressCookie(), staffReauthCookie(seal(keys.reauthResult, STAFF_REAUTH_COOKIE, r, now() + REAUTH_RESULT_TTL_MS))]);

  /** POST /staff/auth/reauth/{provider}: 스캐너 세션을 끝내기 전의 재인증 시작. 작업은 화면이 고르지 않는다 */
  async function reauthStart(req: Request, provider: string): Promise<Response> {
    if (!sameOrigin(req)) return respond(403, '다른 출처의 요청입니다');
    if (!isProvider(provider) || !oidc.has(provider)) return respond(404, '없는 로그인 수단입니다');
    const returnTo = safeReturnTo((await formOf(req)).get('returnTo') ?? '/staff');
    const me = await sessionOf(req);
    if (!me) return redirect(`/staff/login?next=${encodeURIComponent(returnTo)}`);
    const progress: StaffProgress = { p: provider, state: client.randomState(), nonce: client.randomNonce(), verifier: client.randomPKCECodeVerifier(), returnTo, reauth: { ...me, startedAt: now() } };
    try {
      const url = await oidc.authorizationUrl(provider, { redirectUri: callbackUrl(provider), state: progress.state, nonce: progress.nonce, verifier: progress.verifier, extra: reauthPrompt(provider) });
      return redirect(url, [staffProgressCookie(seal(keys.progress, STAFF_PROGRESS_COOKIE, progress, now() + PROGRESS_TTL_MS))]);
    } catch (e) {
      log('staff-reauth.failed', { provider, reason: 'authorize', code: (e as { code?: unknown })?.code });
      return reauthDone(progress, { error: 'failed' });
    }
  }

  /** POST /staff/auth/reauth/token: 화면이 재인증 결과를 한 번 받는다 */
  async function reauthToken(req: Request): Promise<Response> {
    if (!sameOrigin(req)) return respond(403, '다른 출처의 요청입니다');
    const r = unseal<ReauthResult>(reauthKeys, STAFF_REAUTH_COOKIE, cookieOf(req, STAFF_REAUTH_COOKIE), now());
    const clear = [clearStaffReauthCookie()];
    if (!r) return problem(REAUTH_PROBLEM.missing, clear);
    if ('error' in r) return problem(REAUTH_PROBLEM[r.error], clear);
    return respond(200, JSON.stringify({ reauthToken: r.token, provider: r.provider, strength: r.strength, expiresAt: r.expiresAt }), clear, { 'content-type': 'application/json' });
  }

  async function start(req: Request, provider: string): Promise<Response> {
    if (!sameOrigin(req)) return respond(403, '다른 출처의 요청입니다');
    if (!isProvider(provider) || !oidc.has(provider)) return respond(404, '없는 로그인 수단입니다');
    const f = await formOf(req);
    const returnTo = safeReturnTo(f.get('returnTo') ?? '/');
    const deviceId = f.get('deviceId');
    const progress: StaffProgress = {
      p: provider,
      ...{ state: client.randomState(), nonce: client.randomNonce(), verifier: client.randomPKCECodeVerifier() },
      returnTo,
      ...(deviceId && /^[A-Za-z0-9_-]{22}$/.test(deviceId) ? { deviceId } : {}),
    };
    try {
      const url = await oidc.authorizationUrl(provider, {
        redirectUri: callbackUrl(provider),
        state: progress.state,
        nonce: progress.nonce,
        verifier: progress.verifier,
      });
      return redirect(url, [staffProgressCookie(seal(keys.progress, STAFF_PROGRESS_COOKIE, progress, now() + PROGRESS_TTL_MS))]);
    } catch (e) {
      log('staff-login.failed', { provider, reason: 'authorize', code: (e as { code?: unknown })?.code });
      return redirect('/staff/login?error=failed', [clearStaffProgressCookie()]);
    }
  }

  async function callback(req: Request, provider: string): Promise<Response> {
    if (!isProvider(provider)) return loginFailed('provider');
    const prog = unseal<StaffProgress>(progressKeys, STAFF_PROGRESS_COOKIE, cookieOf(req, STAFF_PROGRESS_COOKIE), now());
    if (!prog || prog.p !== provider) return loginFailed('progress', [clearStaffProgressCookie()]);
    const u = new URL(req.url);
    if (u.searchParams.get('state') !== prog.state) return loginFailed('state', [clearStaffProgressCookie()]);
    /** 재인증이 실패하면 로그인 화면이 아니라 떠난 화면으로 돌아간다. 스태프 세션은 그대로다 */
    const reauthFailed = (reason: string, e?: unknown) => {
      log('staff-reauth.failed', { provider, reason, code: (e as { code?: unknown } | undefined)?.code });
      return reauthDone(prog, { error: 'failed' });
    };
    if (prog.reauth && u.searchParams.get('error') !== null) return reauthFailed('provider_error');
    if (u.searchParams.get('error') !== null) return loginFailed('provider_error', [clearStaffProgressCookie()]);
    const here = new URL(`${u.pathname}${u.search}`, staffOrigin);
    let login: Awaited<ReturnType<OidcProviders['callback']>>;
    try {
      login = await oidc.callback(provider, here, prog);
    } catch (e) {
      if (prog.reauth) return reauthFailed('id_token', e);
      return loginFailed('id_token', [clearStaffProgressCookie()]);
    }
    const sub = login.claims.sub;
    const userAgent = (req.headers.get('user-agent') ?? '').slice(0, 512);
    const clientIp = clientIpOf(req);
    const requestId = requestIdOf(req);
    if (prog.reauth) {
      try {
        const { sessionId, accountId, startedAt } = prog.reauth;
        const r = await requestReauthToken(identity, { sessionId, accountId, provider, claims: login.claims, startedAt, now: now(), operation: STAFF_REAUTH_OP, clientIp, userAgent });
        if ('error' in r) log('staff-reauth.rejected', { provider, reason: r.error });
        else log('staff-reauth.completed', { provider, strength: r.strength });
        return reauthDone(prog, r);
      } catch (e) {
        return reauthFailed('identity', e);
      }
    }
    const authMethods = [login.claims.acr, ...(Array.isArray(login.claims.amr) ? login.claims.amr : [])].filter((v): v is string => typeof v === 'string');
    let profile = { email: typeof login.claims.email === 'string' ? login.claims.email : null, emailVerified: login.claims.email_verified === true };
    if (provider === 'naver') {
      try {
        profile = { email: (await oidc.naverProfile(login)).email, emailVerified: false };
      } catch {
        return loginFailed('userinfo', [clearStaffProgressCookie()]);
      }
    } else if (login.claims.email_verified === undefined) {
      try {
        const info = await oidc.userInfoEmail(provider, login);
        profile = { email: info.email ?? profile.email, emailVerified: info.emailVerified };
      } catch {
        profile = { email: profile.email, emailVerified: false };
      }
    }
    try {
      const r = await identity.createSession({
        idempotencyKey: idempotencyKeyOf(keys, prog.state),
        provider,
        providerUserId: sub,
        ...profile,
        deviceId: prog.deviceId ?? null,
        clientIp,
        userAgent,
        requestId,
        authMethods,
        staff: true,
      });
      if (r.kind !== 'session') return loginFailed('unexpected');
      log('staff-login.completed', { provider, newAccount: r.session.newAccount });
      return redirect(prog.returnTo, [clearStaffProgressCookie(), ...staffSessionCookies(r.session, now())]);
    } catch (e) {
      log('staff-login.failed', { provider, reason: 'identity', code: (e as { code?: unknown })?.code });
      return loginFailed('identity', [clearStaffProgressCookie()]);
    }
  }

  async function logout(req: Request): Promise<Response> {
    if (!sameOrigin(req)) return respond(403, '다른 출처의 요청입니다');
    const cookies = clearStaffSessionCookies();
    // 토큰이 이미 만료됐거나 서명이 맞지 않으면 쿠키만 지운다
    const me = await sessionOf(req);
    if (me) await identity.endSession(me, requestIdOf(req)).catch(() => undefined);
    return redirect('/staff/login', cookies);
  }

  return { start, callback, logout, reauthStart, reauthToken };
}
