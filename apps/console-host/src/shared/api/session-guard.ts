// 관제 API의 401을 한곳에서 다룬다(ADR-0505와 같은 규칙). 접근 토큰(15분)만 끝난 것이면 한 번 갱신해 같은 요청을 한 번 다시 보내고,
// 세션이 끝난 것이면 셸에 알린다. 화면마다 401을 따로 다루지 않는다.
// 첫 화면 묶음이 읽으므로 갱신 코드는 401을 받았을 때 가져온다.
import type { ApiClient, Operation } from '@peaket/api-client';

/** 401을 부르는 쪽이 스스로 다루거나, 401이 '자격 증명이 틀렸다'는 답인 작업 */
const HANDLED_BY_CALLER: ReadonlySet<string> = new Set([
  'createOpsAuthSession',
  'createOpsAuthAccessToken',
  'createOpsAuthPasswordChange',
  'createOpsAuthUnlock',
  'createOpsAuthUnlockLink',
  'getMyOpsAuthSession',
  'deleteMyOpsAuthSession',
]);
const INVITATION = /^createOpsAuthInvitation/;

const endedListeners = new Set<() => void>();

/** 쓰던 중에 서버가 이 세션을 끝낸 것으로 답했다(강제 종료·절대 만료 등) */
export function onSessionEnded(fn: () => void): () => void {
  endedListeners.add(fn);
  return () => endedListeners.delete(fn);
}

const isUnauthorized = (e: unknown): boolean => typeof e === 'object' && e !== null && (e as { status?: unknown }).status === 401;

export function guardSession(client: ApiClient): ApiClient {
  async function guard<T>(op: Operation, call: () => Promise<T>): Promise<T> {
    const id = (op as { operationId?: string }).operationId ?? '';
    if (HANDLED_BY_CALLER.has(id) || INVITATION.test(id)) return call();
    const sentAt = Date.now();
    try {
      return await call();
    } catch (e) {
      if (!isUnauthorized(e)) throw e;
      const { refreshIfActive, refreshUnavailable } = await import('./refresh');
      const refreshed = await refreshIfActive(sentAt);
      if (refreshed === 'failed') throw refreshUnavailable();
      if (refreshed === 'ok') return call();
      for (const fn of [...endedListeners]) fn();
      throw e;
    }
  }
  return {
    request: <T>(op: Operation, o?: Parameters<ApiClient['request']>[1]) => guard(op, () => client.request<T>(op, o)),
    send: <T>(op: Operation, o?: Parameters<ApiClient['send']>[1]) => guard(op, () => client.send<T>(op, o)),
  };
}
