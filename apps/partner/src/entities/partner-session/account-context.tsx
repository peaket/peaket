'use client';
// 로그인한 계정의 표시 값을 콘솔 레이아웃에서 한 번 읽어 셸과 화면이 나눠 쓴다(ADR-0508 결정 2·3).
// 역할은 화면을 고르는 데만 쓴다. 권한은 서버가 요청마다 확인한다.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { PartnerSessionSelf } from '@peaket/api-client/model';
import { OPERATIONS, partnerApi } from '@/shared/api';
import type { PartnerSellerProfile } from '@/shared/api/partner-live';
import { afterContent } from '@/shared/lib/after-content';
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

// 역할은 화면을 막고 여는 값이라 붙자마자 읽는다. 어느 콘솔 화면이든 곧바로 쓰므로 실행부를 늦게 가져오지 않는다. 늦게 가져오면 조각을 하나 더
// 받은 뒤에야 요청이 나가 본문까지 밀렸다(판매 현황 LCP, 2026-12-25, docs/frontend.md §5.8). 회사 이름은 표시뿐이라 본문 뒤에 읽는다
async function readSession(signal: AbortSignal): Promise<PartnerSessionSelf> {
  return partnerApi().request<PartnerSessionSelf>(OPERATIONS.getMyPartnerAuthSession, { signal });
}

async function readCompanyName(signal: AbortSignal): Promise<string> {
  await afterContent();
  const profile = await partnerApi().request<PartnerSellerProfile>(OPERATIONS.getPartnerSellerProfile, { signal });
  return profile.seller.legalName;
}

/** 한 번 읽는다. 실패했을 때만 다시 부르고, 다시 읽는 동안 loading으로 돌아가지 않아 그려 둔 화면이 흔들리지 않는다 */
function useRead<T>(load: (signal: AbortSignal) => Promise<T>): [Read<T>, () => void] {
  const [read, setRead] = useState<Read<T>>({ status: 'loading' });
  const abortRef = useRef<AbortController | null>(null);

  const start = useCallback(() => {
    const abort = new AbortController();
    abortRef.current = abort;
    load(abort.signal).then(
      (value) => {
        if (!abort.signal.aborted) setRead({ status: 'ready', value });
      },
      () => {
        if (!abort.signal.aborted) setRead({ status: 'failed', retrying: false });
      },
    );
  }, [load]);

  useEffect(() => {
    start();
    return () => abortRef.current?.abort();
  }, [start]);

  const retry = useCallback(() => {
    if (read.status !== 'failed' || read.retrying) return;
    setRead({ status: 'failed', retrying: true });
    start();
  }, [read, start]);

  return [read, retry];
}

export function PartnerAccountProvider({ children }: { children: ReactNode }) {
  const [session, retrySession] = useRead(readSession);
  const [company, retryCompany] = useRead(readCompanyName);
  const [adminRefused, setAdminRefused] = useState(false);

  const account = useMemo<PartnerAccount>(
    () => ({
      view: accountViewOf(session, company),
      session,
      adminRefused,
      markAdminRefused: () => setAdminRefused(true),
      retry: () => {
        retrySession();
        retryCompany();
      },
    }),
    [session, company, adminRefused, retrySession, retryCompany],
  );
  return <PartnerAccountContext value={account}>{children}</PartnerAccountContext>;
}
