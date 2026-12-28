// 가짜 API의 팬 계정·가입·휴대폰 본인확인 경로(openapi identity, ADR-0202·0203·0631)
import { http, HttpResponse } from 'msw';
import type { Feature } from '../shared/feature.ts';
import { answeringRejections, badRequest, problemsFrom, unauthorized } from '../shared/problem.ts';
import { fanOnly, readJson } from '../shared/request.ts';
import { reject } from '../shared/rejection.ts';
import { type Account, accountSummary, type Accounts, DEMO_ACCOUNT_PHONE, type FanStage, MEMBER_PERSON, setVerification } from './accounts.ts';
import { IDV_TTL_MS } from './agency.ts';
import { nicknameInvalid, nicknameTaken } from './nickname.ts';
import { createVerifications, type Purpose } from './verification.ts';

export type IdentityOptions = {
  /** 비로그인 401에 싣는 끝난 까닭(ADR-0235, 로그인 화면의 ?ended= 안내). 빈 값이면 싣지 않는다 */
  fanEnded: string;
  /** 기관 창 방식 popup | redirect, 기관 장애 down */
  verify: string;
};
export const IDENTITY_DEFAULTS: IdentityOptions = { fanEnded: '', verify: 'popup' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PURPOSES = ['FIRST', 'REVERIFY', 'MINOR_CONTRACT', 'CONTACT'];
const VERIFICATION_KINDS = ['valid', 'soon', 'expired', 'unknown'];
const NEXT_MAX_LENGTH = 512;
/** openapi createIdentityVerification의 next 규칙(docs/frontend.md §5.14.3 safeNext와 같다) */
const SAFE_NEXT = /^(?!.*%(?:2[fF]%2[fF]|5[cC]))\/(?!\/)[^\\\u0000-\u001f\u007f]*$/;
/** 팬 쿠키 둘을 지운다(가짜 API는 쿠키를 주지 않지만 계약 모양대로 머리를 싣는다) */
const EXPIRED_FAN_COOKIES = ['__Secure-peaket_at=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Strict', '__Secure-peaket_rt=; Path=/v1/identity/access-tokens; Max-Age=0; Secure; HttpOnly; SameSite=Strict'];

const problem = problemsFrom({
  'already-verified': [409, '이미 본인확인을 마친 계정입니다'],
  'duplicate-account': [409, '이미 다른 계정에서 본인확인한 분입니다. 그 계정으로 로그인해 주세요'],
  'identity-verification-required': [403, '휴대폰 본인확인을 먼저 해 주세요'],
  'next-invalid': [400, '돌아갈 주소가 같은 출처 경로가 아닙니다'],
  'nickname-invalid': [400, '닉네임 꼴이 맞지 않습니다'],
  'nickname-taken': [409, '이미 사용 중인 닉네임입니다'],
  'provider-down': [503, '지금은 본인확인을 할 수 없습니다', 30],
  'purpose-not-supported': [400, '아직 받지 않는 본인확인 목적입니다'],
  'refresh-token-invalid': [401, '다시 로그인해 주세요'],
  'signup-already-completed': [409, '이미 가입을 마친 계정입니다'],
  'under-14': [403, '만 14세 미만은 피켓을 이용할 수 없습니다'],
  'verification-not-found': [404, '본인확인 건을 찾을 수 없습니다'],
});

type Deps = { now: () => number; options: IdentityOptions; accounts: Accounts; idvUrl: string; idvSecret: Uint8Array };

export function createIdentityMock({ now, options, accounts, idvUrl, idvSecret }: Deps): Feature {
  const verifications = createVerifications({ now, secret: idvSecret });
  const signedIn = fanOnly((request) => accounts.of(request).fan !== 'guest');

  const account = [
    http.get('/v1/identity/me', signedIn(({ request }) => HttpResponse.json(accountSummary(accounts.of(request))))),

    // 토큰 갱신: 비로그인이면 401(갱신 거절 → 화면은 비로그인), 아니면 204. 이 경로가 없으면 404가 일시 장애로 읽힌다(docs/frontend.md §4.1 '401')
    http.post('/v1/identity/access-tokens', ({ request }) => {
      if (accounts.of(request).fan !== 'guest') return new HttpResponse(null, { status: 204 });
      return options.fanEnded ? problem('refresh-token-invalid', { ended: options.fanEnded }) : unauthorized();
    }),
  ];

  const signup = [
    http.post('/v1/identity/nickname-checks', signedIn(async ({ request }) => {
      const nickname = (await readJson(request))?.nickname;
      if (typeof nickname !== 'string') return badRequest();
      if (nicknameInvalid(nickname)) return HttpResponse.json({ available: false, reason: 'invalid' });
      return HttpResponse.json(nicknameTaken(nickname) ? { available: false, reason: 'taken' } : { available: true });
    })),

    http.post('/v1/identity/signup-completions', signedIn(answeringRejections(problem, async ({ request }) => {
      const me = accounts.of(request);
      if (me.fan === 'closing') return problem('under-14');
      if (me.fan !== 'pending') return problem('signup-already-completed');
      const body = await readJson(request);
      if (!isSignupBody(body)) return badRequest();
      completeSignup(me, body.nickname, now());
      return HttpResponse.json(accountSummary(me));
    }))),

    http.post('/v1/identity/signup-cancellations', signedIn(async ({ request }) => {
      const me = accounts.of(request);
      if (me.fan !== 'pending') return problem('signup-already-completed');
      if ((await readJson(request))?.reason !== 'UNDER_14') return badRequest();
      me.fan = 'guest';
      return new HttpResponse(null, { status: 204, headers: EXPIRED_FAN_COOKIES.map((cookie): [string, string] => ['set-cookie', cookie]) });
    })),
  ];

  const view = (attempt: ReturnType<typeof verifications.attemptOf>) =>
    HttpResponse.json({ verificationId: attempt.verificationId, purpose: attempt.purpose, status: attempt.status, next: attempt.next, restrictedUntil: null });

  const verification = [
    http.post('/v1/identity/verifications', signedIn(answeringRejections(problem, async ({ request }) => {
      const body = await readJson(request);
      if (!isVerificationBody(body)) return badRequest();
      if (!SAFE_NEXT.test(body.next)) return problem('next-invalid');
      if (body.purpose === 'MINOR_CONTRACT') return problem('purpose-not-supported');

      const attempt = verifications.start(accounts.of(request), (body.purpose ?? 'FIRST') as Purpose, body.next);
      if (options.verify === 'down') return problem('provider-down');
      return HttpResponse.json(
        {
          verificationId: attempt.verificationId,
          window: { url: idvUrl, method: 'POST', fields: { verificationId: attempt.verificationId }, mode: options.verify === 'redirect' ? 'REDIRECT' : 'POPUP' },
          expiresAt: new Date(attempt.createdAt + IDV_TTL_MS).toISOString(),
        },
        { status: 201 },
      );
    }))),

    http.get<{ id: string }>('/v1/identity/verifications/:id/result', signedIn(answeringRejections(problem, ({ params }) => view(verifications.attemptOf(params.id))))),

    http.post<{ id: string }>('/v1/identity/verifications/:id/result', signedIn(answeringRejections(problem, async ({ request, params }) => {
      if (!UUID.test(params.id)) return problem('verification-not-found');
      verifications.attemptOf(params.id);
      const providerResult = providerResultOf(await readJson(request));
      if (!providerResult) return badRequest();
      return view(verifications.complete(accounts.of(request), params.id, providerResult));
    }))),
  ];

  return { handlers: [...account, ...signup, ...verification] };
}

/** /__mock/state의 fan·phone·verification으로 계정을 바꾼다. */
export function changeAccount(account: Account, query: URLSearchParams, now: number) {
  const fan = query.get('fan');
  const phone = query.get('phone');
  const verification = query.get('verification');
  if (phone) account.accountPhone = phone === 'none' ? null : DEMO_ACCOUNT_PHONE;
  if (fan) {
    account.fan = fan as FanStage;
    account.nickname = undefined;
    account.person = fan === 'member' ? MEMBER_PERSON : null;
    setVerification(account, fan === 'member' ? 'valid' : 'unknown', now);
  }
  if (verification && VERIFICATION_KINDS.includes(verification)) setVerification(account, verification, now);
}

/** 본인확인과 그때 확인한 번호가 있어야 마친다. 본문의 번호는 쓰지 않는다(ADR-0631) */
function completeSignup(account: Account, nickname: string, now: number) {
  if (nicknameInvalid(nickname)) reject('nickname-invalid');
  if (nicknameTaken(nickname)) reject('nickname-taken');
  if (account.verifiedUntil === null || account.verifiedUntil <= now || account.accountPhone === null) reject('identity-verification-required');
  account.fan = 'member';
  account.nickname = nickname.normalize('NFC').trim();
}

const isSignupBody = (body: any): body is { nickname: string } =>
  body?.ageOver14 === true && body.consents?.terms === true && body.consents.privacy === true && typeof body.consents.marketing === 'boolean' && typeof body.nickname === 'string';

const isVerificationBody = (body: any): body is { purpose?: string; next: string } =>
  Boolean(body) &&
  typeof body === 'object' &&
  Object.keys(body).every((key) => key === 'purpose' || key === 'next') &&
  typeof body.next === 'string' &&
  body.next.length <= NEXT_MAX_LENGTH &&
  PURPOSES.includes(body.purpose ?? 'FIRST');

/** 본문의 providerResult(글자 칸만 든 객체). 꼴이 틀리면 undefined */
function providerResultOf(body: any): Record<string, string> | undefined {
  const result = body?.providerResult;
  if (!result || Object.keys(body).length !== 1 || typeof result !== 'object' || Array.isArray(result)) return undefined;
  return Object.values(result).every((value) => typeof value === 'string') ? result : undefined;
}
