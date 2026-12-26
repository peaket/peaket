'use client';
// 로그인한 계정의 표시 값을 콘솔 레이아웃에서 한 번 읽어 셸과 화면이 나눠 쓴다(ADR-0508 결정 2·3).
// 역할은 화면을 고르는 데만 쓴다. 권한은 서버가 요청마다 확인한다.
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { confirmIdentity } from '@peaket/api-client/query/session';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import type { PartnerSellerProfile } from '@/shared/api/partner-live';
import { mySessionQuery, sellerProfileQuery } from '@/shared/api/queries/account';
import { useContentShown } from '@/shared/lib/after-content';
import { accountViewOf, type AccountView, type Read, type SessionRead } from './model';

export interface PartnerAccount {
  view: AccountView;
  session: SessionRead;
  /** 서버가 역할이 모자라 거절했다(역할을 읽지 못했거나 그 사이 역할이 바뀐 때) */
  adminRefused: boolean;
  markAdminRefused: () => void;
  /** 실패한 읽기만 다시 부른다 */
  retry: () => void;
}

// 콘솔 레이아웃 밖(시안·부품 시험)에서는 계정을 읽지 않는다. 역할을 모르므로 관리자 화면을 그리고 서버에 맡긴다
const UNREAD: SessionRead = { status: 'failed', retrying: false };
const PartnerAccountContext = createContext<PartnerAccount>({
  view: accountViewOf(UNREAD, UNREAD),
  session: UNREAD,
  adminRefused: false,
  markAdminRefused: () => {},
  retry: () => {},
});

export const usePartnerAccount = (): PartnerAccount => useContext(PartnerAccountContext);

const companyNameOf = (profile: PartnerSellerProfile): string => profile.seller.legalName;

/** 한 번 실패한 읽기를 다시 부르는 동안은 loading이 아니라 retrying이다(그려 둔 실패 글이 뼈대로 흔들리지 않게) */
function useRead<T>({ data, isError, errorUpdateCount }: UseQueryResult<T>): Read<T> {
  return useMemo(() => {
    if (data !== undefined) return { status: 'ready', value: data };
    if (errorUpdateCount === 0) return { status: 'loading' };
    return { status: 'failed', retrying: !isError };
  }, [data, isError, errorUpdateCount]);
}

const hasFailed = (read: Read<unknown>): boolean => read.status === 'failed' && !read.retrying;

export function PartnerAccountProvider({ children }: { children: ReactNode }) {
  const sessionQuery = useQuery(mySessionQuery);
  // 회사 이름은 표시뿐이라 본문 뒤에 읽는다. 함께 나가면 본문보다 먼저 줄을 서서 판매 현황 LCP가 늦었다(docs/frontend.md §5.8).
  // 화면이 같은 값을 먼저 부르면 그 값을 바로 쓴다
  const isContentShown = useContentShown();
  const companyQuery = useQuery({ ...sellerProfileQuery, select: companyNameOf, enabled: isContentShown });
  const session = useRead(sessionQuery);
  const company = useRead(companyQuery);
  const { refetch: readSessionAgain } = sessionQuery;
  const { refetch: readCompanyAgain } = companyQuery;
  const [adminRefused, setAdminRefused] = useState(false);

  const self = sessionQuery.data;
  useEffect(() => {
    if (self) confirmIdentity(JSON.stringify([self.accountKey, self.emailMasked, self.displayName, self.role]));
  }, [self]);

  const account = useMemo<PartnerAccount>(
    () => ({
      view: accountViewOf(session, company),
      session,
      adminRefused,
      markAdminRefused: () => setAdminRefused(true),
      retry: () => {
        if (hasFailed(session)) void readSessionAgain();
        if (hasFailed(company)) void readCompanyAgain();
      },
    }),
    [session, company, adminRefused, readSessionAgain, readCompanyAgain],
  );
  return <PartnerAccountContext value={account}>{children}</PartnerAccountContext>;
}
