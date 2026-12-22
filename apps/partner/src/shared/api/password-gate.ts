// 비밀번호를 바꿔야 하는 세션(403 password-change-required)을 한곳에서 알아챈다(ADR-0519 결정 1, auth-controls §3.5).
// - 어느 파트너 API든 이 답을 받으면 문이 닫힌다. 콘솔 레이아웃이 구독해 셸과 화면 대신 비밀번호 바꾸기 카드를 보인다.
// - 닫힌 동안에는 비밀번호 바꾸기와 로그아웃 말고는 서버에 보내지 않고 같은 오류로 바로 답한다. 가려진 화면의 조회 주기가 서버를 되풀이해 부르지 않는다.
// - 다시 열 때, 지금 화면이 처음 읽기부터 거절됐으면 새로 그려야 하고, 이미 쓰던 화면이면 그대로 둔다.
// 첫 화면 묶음(셸)이 읽으므로 의존 없이 작게 둔다. 비밀 값은 두지 않는다.
import type { ApiClient, Operation } from '@peaket/api-client';
import { problemName } from './problem.ts';

const REQUIRED = 'password-change-required';
/** 문이 닫혀도 서버가 받는 작업(토큰 갱신은 이 클라이언트를 거치지 않는다) */
const ALWAYS_SENT: ReadonlySet<string> = new Set(['createPartnerAuthPasswordChange', 'deleteMyPartnerAuthSession']);
/** 셸이 화면과 상관없이 읽는 것. 거절돼도 화면의 내용이 빠진 것은 아니다 */
const SHELL_READS: ReadonlySet<string> = new Set(['getPartnerNotificationUnreadCount', 'listPartnerNotifications', 'getMyPartnerAuthSession']);
/** 셸도 화면도 읽는 것. 읽혔다고 화면이 떴다는 뜻은 아니다 */
const SHARED_READS: ReadonlySet<string> = new Set(['getPartnerSellerProfile']);

/** 지금 연 화면이 서버에서 무엇이든 읽었는지, 읽다가 이 답으로 거절됐는지 */
interface PageReads {
  path: string | null;
  loaded: boolean;
  refused: boolean;
}

let closed = false;
/** 문을 다시 연 횟수. 열기 전에 보낸 요청의 늦은 거절이 문을 다시 닫지 않게 한다 */
let reopened = 0;
let page: PageReads = { path: null, loaded: false, refused: false };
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

/** 콘솔의 화면이 바뀌었다. 새 화면의 읽기를 처음부터 센다. 첫 화면은 그리기 전에 보낸 요청(홈)도 제 것이라 그대로 둔다 */
export function enterPage(path: string): void {
  if (page.path === null) page.path = path;
  else if (page.path !== path) page = { path, loaded: false, refused: false };
}

/** 비밀번호를 바꿔 제한이 풀렸다. 화면을 새로 그려야 하면 true, 쓰던 화면을 그대로 두면 되면 false */
export function openPasswordGate(): boolean {
  const mustReload = page.refused && !page.loaded;
  page.refused = false;
  reopened += 1;
  setClosed(false);
  return mustReload;
}

const refusal = () => Object.assign(new Error('비밀번호를 바꾸기 전에는 보내지 않는다'), { status: 403 as const, type: REQUIRED });

/** 클라이언트의 request·send를 감싼다 */
export function watchPasswordGate(client: ApiClient): ApiClient {
  async function watch<T>(op: Operation, call: () => Promise<T>): Promise<T> {
    const id = (op as { operationId?: string }).operationId ?? '';
    const isPageRead = op.method === 'GET' && !SHELL_READS.has(id);
    const at = page;
    const sentAfter = reopened;
    try {
      if (closed && !ALWAYS_SENT.has(id)) throw refusal();
      const result = await call();
      if (isPageRead && !SHARED_READS.has(id)) at.loaded = true;
      return result;
    } catch (e) {
      if ((e as { status?: unknown } | null)?.status === 403 && problemName(e) === REQUIRED) {
        if (isPageRead) at.refused = true;
        if (sentAfter === reopened) setClosed(true);
      }
      throw e;
    }
  }
  const request: ApiClient['request'] = <T>(op: Operation, o?: Parameters<ApiClient['request']>[1]) => watch(op, () => client.request<T>(op, o));
  const send: ApiClient['send'] = <T>(op: Operation, o?: Parameters<ApiClient['send']>[1]) => watch(op, () => client.send<T>(op, o));
  return { request, send };
}
