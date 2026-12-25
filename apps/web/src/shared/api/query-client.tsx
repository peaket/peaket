'use client';
// 소비자 웹의 서버 값 캐시 하나(docs/frontend.md §3.1.1). TanStack Query를 싣는 파일이라 첫 화면 묶음에 넣지 않는다.
// 공급자를 앱 셸에 두면 모든 화면의 첫 JS가 커지므로, 질의를 쓰는 화면이 늦게 싣는 자기 묶음의 맨 바깥에 WebQueryProvider를 둔다.
// 정적 공연 페이지처럼 첫 화면에 바로 보이는 값은 '@peaket/api-client/query/late'의 useLateQuery로 같은 캐시를 읽는다.
import { useState, type ReactNode } from 'react';
import { FRESHNESS, createQueryClient } from '@peaket/api-client/query';
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';

let browserClient: QueryClient | undefined;

/** 브라우저에서는 문서에 하나라 어느 화면에서 읽어도 같은 캐시다. 서버에서 그릴 때는 부를 때마다 새로 만든다 */
export function webQueryClient(): QueryClient {
  if (typeof window === 'undefined') return createQueryClient();
  browserClient ??= createQueryClient();
  return browserClient;
}

/**
 * 내 찜·알림 신청처럼 이 사람만 바꾸는 값의 신선도. 화면이 쓴 뒤 스스로 고치므로 창을 오갈 때마다 다시 묻지 않는다
 * (온세일을 기다리며 창을 오가는 사람만큼 개인 요청이 늘지 않게)
 */
export const OWN_CHOICES = { ...FRESHNESS.account, refetchOnWindowFocus: false, refetchOnReconnect: false } as const;

export function WebQueryProvider({ children }: { children: ReactNode }) {
  const [client] = useState(webQueryClient);
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
