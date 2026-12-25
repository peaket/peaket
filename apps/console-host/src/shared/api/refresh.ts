// 관제 액세스 토큰 갱신(POST /v1/ops/auth/access-tokens, 토큰은 15분). 세션 읽기의 401과 관제 흐름의 닫힘이 함께 쓴다.
// 같은 때 여러 곳이 불러도 요청은 하나다. 겹쳐 보내면 같은 리프레시 토큰을 두 번 써 재사용 탐지에 걸릴 수 있다.
import { ensureConsoleApi } from './index';

/** unauthorized면 세션이 끝난 것이다(로그아웃·강제 종료·유휴·절대 만료). failed는 일시 장애다 */
export type RefreshResult = 'ok' | 'unauthorized' | 'failed';

let refreshing: Promise<RefreshResult> | undefined;

async function refreshOnce(): Promise<RefreshResult> {
  if (!ensureConsoleApi()) return 'failed';
  try {
    const { createOpsAuthAccessToken } = await import('@peaket/api-client/endpoints/ops');
    await createOpsAuthAccessToken();
    return 'ok';
  } catch (e) {
    return (e as { status?: number } | null)?.status === 401 ? 'unauthorized' : 'failed';
  }
}

export function refreshOpsToken(): Promise<RefreshResult> {
  refreshing ??= refreshOnce().finally(() => {
    refreshing = undefined;
  });
  return refreshing;
}
