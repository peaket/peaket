// 내 관리 세션(GET /v1/ops/auth/sessions/me)의 캐시. 셸과 화면이 함께 열릴 때 요청을 하나로 묶고, 화면을 옮기면 다시 읽어 바뀐 역할을 안다.
import { useMemo } from 'react';
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import { queryOptions, useQuery } from '@tanstack/react-query';
import { queryClient } from './query-client';
import { isRefreshUnavailable, refreshIfActive, refreshOpsToken, refreshUnavailable, type RefreshResult } from './refresh';
import { opsSessionFailureOf, requestOpsSession, type OpsSessionResult, type OpsSessionSelf } from './session';

/**
 * 401이면 접근 토큰만 끝난 것일 수 있다. 한 번 갱신하고 다시 읽는다. 갱신이 거절되거나 다시 읽어도 401이면 그 401을 던진다(세션이 끝났다).
 * 갱신이 일시 장애거나 사람 입력이 없어 쉬는 중이면 401이 아닌 오류를 던져 로그인 화면으로 보내지 않는다
 */
async function readSession(): Promise<OpsSessionSelf> {
  const sentAt = Date.now();
  try {
    return await requestOpsSession();
  } catch (e) {
    if (opsSessionFailureOf(e).kind !== 'unauthorized') throw e;
    const refreshed = await refreshIfActive(sentAt);
    if (refreshed === 'unauthorized') throw e;
    if (refreshed === 'failed') throw refreshUnavailable();
    return requestOpsSession();
  }
}

const opsSessionQuery = queryOptions({
  queryKey: apiKey('/v1/ops/auth/sessions/me'),
  queryFn: readSession,
  ...FRESHNESS.session,
  // 셸은 세션을 받는 동안 화면을 거둔다. 실패한 뒤 열린 화면이 저절로 다시 물으면 셸이 화면을 거두고 다시 열기를 끝없이 되풀이한다
  retryOnMount: false,
});

/**
 * 지금 세션. 받는 중이면 result가 null이다.
 * 한 번 받은 세션은 뒤에서 다시 읽다가 잠깐 실패해도 두고, 갱신한 뒤에도 401일 때만 끝난 것으로 본다
 */
export function useOpsSession({ enabled = true }: { enabled?: boolean } = {}): { result: OpsSessionResult | null; retry: () => void } {
  const { data, error, refetch } = useQuery({ ...opsSessionQuery, enabled });
  const result = useMemo<OpsSessionResult | null>(() => {
    const failure = error ? opsSessionFailureOf(error) : null;
    if (failure?.kind === 'unauthorized') return failure;
    return data ? { kind: 'session', session: data } : failure;
  }, [data, error]);
  return { result, retry: () => void refetch() };
}

/** 부르는 함수 안에서 세션이 필요할 때. 막 읽은 것이 있으면 나눠 쓴다. 실패는 api-client의 오류 그대로 던진다 */
export const readOpsSession = (): Promise<OpsSessionSelf> => queryClient.fetchQuery(opsSessionQuery);

/** 로그인을 막 마친 뒤 지금 서버의 세션을 꼭 새로 묻는다(막 받은 토큰이라 401이어도 갱신하지 않는다). 답은 캐시에 남아 곧 열리는 셸이 다시 묻지 않는다 */
export async function readNewOpsSession(): Promise<OpsSessionResult> {
  try {
    return { kind: 'session', session: await queryClient.fetchQuery({ ...opsSessionQuery, queryFn: requestOpsSession, staleTime: 0 }) };
  } catch (e) {
    return opsSessionFailureOf(e);
  }
}

/** 서버 세션을 지금 늘린다. 갱신을 쉬는 동안 받지 못한 조회도 다시 읽는다 */
export async function keepSessionAlive(): Promise<RefreshResult> {
  const refreshed = await refreshOpsToken();
  if (refreshed === 'ok') void queryClient.refetchQueries({ type: 'active', predicate: ({ state }) => isRefreshUnavailable(state.error) });
  return refreshed;
}
