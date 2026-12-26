// 비밀번호를 바꿔야 하는 세션(403 password-change-required)을 한곳에서 알아챈다(ADR-0605, auth-controls §3.5).
// - 어느 관제 API든 이 답을 받으면 문이 닫힌다. 콘솔 셸이 구독해 셸과 화면 대신 비밀번호 바꾸기 카드를 보인다.
// - 닫힌 동안에는 이 세션에 서버가 받아 주는 작업만 보내고, 나머지는 같은 오류로 바로 답한다. 가려진 화면의 조회가 서버를 되풀이해 부르지 않는다.
// 첫 화면 묶음(셸)이 읽으므로 의존 없이 작게 둔다. 비밀 값은 두지 않는다.
import type { ApiClient, Operation } from '@peaket/api-client';

export const PASSWORD_CHANGE_REQUIRED = 'password-change-required';
/** 이 세션에도 서버가 받아 주는 작업 */
const ALWAYS_SENT: ReadonlySet<string> = new Set(['createOpsAuthPasswordChange', 'deleteMyOpsAuthSession', 'createOpsAuthAccessToken']);

let closed = false;
/** 문을 연 횟수. 열기 전에 보낸 요청의 늦은 거절이 문을 다시 닫지 않게 한다 */
let openings = 0;
const listeners = new Set<() => void>();

function setClosed(next: boolean): void {
  if (closed === next) return;
  closed = next;
  for (const fn of [...listeners]) fn();
}

export function subscribePasswordGate(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export const isPasswordGateClosed = (): boolean => closed;

/** 비밀번호를 바꿔 제한이 풀렸거나, 이 세션을 떠났다 */
export function openPasswordGate(): void {
  openings += 1;
  setClosed(false);
}

const isRefusal = (e: unknown): boolean => {
  const { status, type } = (typeof e === 'object' && e !== null ? e : {}) as { status?: unknown; type?: unknown };
  return status === 403 && typeof type === 'string' && type.split('/').pop() === PASSWORD_CHANGE_REQUIRED;
};

/** 클라이언트의 request·send를 감싼다 */
export function watchPasswordGate(client: ApiClient): ApiClient {
  async function watch<T>(op: Operation, call: () => Promise<T>): Promise<T> {
    if (closed && !ALWAYS_SENT.has((op as { operationId?: string }).operationId ?? '')) {
      throw Object.assign(new Error('비밀번호를 바꾸기 전에는 보내지 않는다'), { status: 403, type: PASSWORD_CHANGE_REQUIRED });
    }
    const sentAfter = openings;
    try {
      return await call();
    } catch (e) {
      if (sentAfter === openings && isRefusal(e)) setClosed(true);
      throw e;
    }
  }
  const request: ApiClient['request'] = <T>(op: Operation, o?: Parameters<ApiClient['request']>[1]) => watch(op, () => client.request<T>(op, o));
  const send: ApiClient['send'] = <T>(op: Operation, o?: Parameters<ApiClient['send']>[1]) => watch(op, () => client.send<T>(op, o));
  return { request, send };
}
