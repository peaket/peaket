// 소셜 로그인 제공자(docs/features/identity.md §2, ADR-0119). 운영의 issuer는 제공자가 공개한 OIDC 발견 문서의 값으로 고정한다
// (asvs/auth.md 10.5.3, 2026-10-28 확인). 로컬·CI만 모의 제공자 주소로 바꿀 수 있다.
export const PROVIDERS = ['kakao', 'naver', 'google'] as const;
export type Provider = (typeof PROVIDERS)[number];

export const PROVIDER_ISSUER: Readonly<Record<Provider, string>> = Object.freeze({
  kakao: 'https://kauth.kakao.com',
  naver: 'https://nid.naver.com',
  google: 'https://accounts.google.com',
});

/**
 * 로그인할 때 제공자에게 요청하는 권한(scope). 제공자가 모르는 값을 하나라도 넣으면 로그인 전체가 거절된다(2026-12-17 실제 로그인으로 확인).
 * 네이버 발견 문서의 scopes_supported는 openid·profile뿐이고, 카카오의 이메일 동의 항목 ID는 email이 아니라 account_email이다.
 */
export const PROVIDER_SCOPE: Readonly<Record<Provider, string>> = Object.freeze({
  kakao: 'openid account_email',
  naver: 'openid',
  google: 'openid email',
});

export const isProvider = (v: unknown): v is Provider => typeof v === 'string' && (PROVIDERS as readonly string[]).includes(v);

/** identity.proto Provider 이름 */
export const PROTO_PROVIDER: Readonly<Record<Provider, string>> = Object.freeze({ kakao: 'PROVIDER_KAKAO', naver: 'PROVIDER_NAVER', google: 'PROVIDER_GOOGLE' });
