// 월렛 재인증이 브라우저에서 쓰는 것: 떠날 때 표시를 두는 탭 저장소와 다시 로그인할 소셜 제공자 찾기.
import type { TabStorageLike } from './reauth-return.ts';

/** 탭 저장소(sessionStorage). 막혀 있으면 아무것도 남기지 않는다 */
export const tabStore: TabStorageLike = {
  getItem: (k) => {
    try {
      return sessionStorage.getItem(k);
    } catch {
      return null;
    }
  },
  setItem: (k, v) => {
    try {
      sessionStorage.setItem(k, v);
    } catch {
      // 저장소가 막혀 있으면 돌아온 뒤 다시 누르게 된다
    }
  },
  removeItem: (k) => {
    try {
      sessionStorage.removeItem(k);
    } catch {
      // 없다
    }
  },
};

/** 재인증할 소셜 제공자(지금 계정에 연결된 첫 수단). 읽지 못하면 undefined */
export async function linkedProvider(): Promise<string | undefined> {
  const [{ FAN_OPERATIONS: OPERATIONS }, api] = await Promise.all([import('@peaket/api-client'), import('@/shared/api')]);
  const client = api.browserApiClient();
  if (!client) return undefined;
  const r = await api.withFanRefresh(() => client.send<{ providers?: { provider?: unknown }[] }>(OPERATIONS.getIdentityProviders));
  return (r.data.providers ?? []).map((p) => p.provider).find((p): p is string => typeof p === 'string' && p.length > 0);
}
