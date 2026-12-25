// 내 관리 세션(GET /v1/ops/auth/sessions/me)의 캐시. 셸과 화면이 함께 열릴 때 요청을 하나로 묶고, 화면을 옮기면 다시 읽어 바뀐 역할을 안다.
import { useMemo } from 'react';
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import { queryOptions, useQuery } from '@tanstack/react-query';
import { queryClient } from './query-client';
import { opsSessionFailureOf, requestOpsSession, type OpsSessionResult, type OpsSessionSelf } from './session';

const opsSessionQuery = queryOptions({
  queryKey: apiKey('/v1/ops/auth/sessions/me'),
  queryFn: requestOpsSession,
  ...FRESHNESS.session,
});

/**
 * 지금 세션. 받는 중이면 result가 null이다.
 * 한 번 받은 세션은 뒤에서 다시 읽다가 실패해도 둔다. 그때의 401은 접근 토큰만 끝난 것일 수 있고, 갱신과 세션 끝남은 관제 흐름(shared/api/live)이 가린다
 */
export function useOpsSession({ enabled = true }: { enabled?: boolean } = {}): { result: OpsSessionResult | null; retry: () => void } {
  const { data, error, refetch } = useQuery({ ...opsSessionQuery, enabled });
  const result = useMemo<OpsSessionResult | null>(() => {
    if (data) return { kind: 'session', session: data };
    return error ? opsSessionFailureOf(error) : null;
  }, [data, error]);
  return { result, retry: () => void refetch() };
}

/** 부르는 함수 안에서 세션이 필요할 때. 막 읽은 것이 있으면 나눠 쓴다. 실패는 api-client의 오류 그대로 던진다 */
export const readOpsSession = (): Promise<OpsSessionSelf> => queryClient.fetchQuery(opsSessionQuery);

/** 로그인을 막 마친 뒤 지금 서버의 세션을 꼭 새로 묻는다. 답은 캐시에 남아 곧 열리는 셸이 다시 묻지 않는다 */
export async function readNewOpsSession(): Promise<OpsSessionResult> {
  try {
    return { kind: 'session', session: await queryClient.fetchQuery({ ...opsSessionQuery, staleTime: 0 }) };
  } catch (e) {
    return opsSessionFailureOf(e);
  }
}
