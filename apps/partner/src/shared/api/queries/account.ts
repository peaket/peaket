// 로그인한 계정과 우리 회사의 읽기. 셸·'내 계정'·판매자 정보·공연 개요가 같은 값을 나눠 쓴다(같은 때 여러 곳이 읽어도 요청은 한 번이다).
// 내 세션(역할)은 화면을 막고 여는 값이라 실행부를 바로 가져온다. 늦게 가져오면 요청이 본문까지 밀린다(판매 현황 LCP, docs/frontend.md §5.8).
// 나머지의 실행부는 늦게 가져온다. 셸이 첫 화면에 싣는 파일이라 첫 JS가 커진다.
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import type { PartnerSessionSelf } from '@peaket/api-client/model';
import { queryOptions } from '@tanstack/react-query';
import { OPERATIONS, partnerApi } from '@/shared/api';

export const mySessionQuery = queryOptions({
  queryKey: apiKey('/v1/partner/auth/sessions/me'),
  queryFn: ({ signal }) => {
    return partnerApi().request<PartnerSessionSelf>(OPERATIONS.getMyPartnerAuthSession, { signal });
  },
  ...FRESHNESS.session,
});

export const sellerProfileQuery = queryOptions({
  queryKey: apiKey('/v1/partner/seller-profile'),
  queryFn: async ({ signal }) => (await import('@/shared/api/partner-live')).getPartnerSellerProfile(signal),
  ...FRESHNESS.account,
});

/** 정산 계좌(은행과 끝 네 자리). 바꾸는 화면이 If-Match 판을 여기서 읽으므로 열 때마다 새로 묻는다 */
export const payoutAccountQuery = queryOptions({
  queryKey: apiKey('/v1/partner/payout-account'),
  queryFn: async ({ signal }) => (await import('@/shared/api/partner-live')).getPayoutAccount(signal),
  ...FRESHNESS.decision,
});

/** 인증 앱·복구 코드·패스키 수 같은 보안 요약 */
export const securitySettingsQuery = queryOptions({
  queryKey: apiKey('/v1/partner/auth/security-settings'),
  queryFn: async ({ signal }) => (await import('@/shared/api/partner-live')).getPartnerAuthSecuritySettings(signal),
  ...FRESHNESS.account,
});

/** 로그인한 기기들 */
export const signedInDevicesQuery = queryOptions({
  queryKey: apiKey('/v1/partner/auth/sessions'),
  queryFn: async ({ signal }) => (await import('@/shared/api/partner-live')).getPartnerAuthSessions(signal),
  ...FRESHNESS.account,
});
