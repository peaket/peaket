// 쿠키 인증 요청 한 번과 401 뒤 갱신·다시 보내기 한 번(docs/frontend.md §4.1 '401'·'api-client 밖의 호출').
// 로그인한 기기(팬)와 스캐너 세션(현장 스태프)이 함께 쓴다. 경로 별칭이 없어 node 시험이 바로 읽는다.
import { fetchOnce } from './timed-fetch.ts';
import type { RefreshResult } from './token-refresh.ts';

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** 문제 상세 type의 끝(예: …/problems/session-not-found → session-not-found). 아니면 '' */
export async function problemType(r: Response): Promise<string> {
  try {
    const b = (await r.json()) as { type?: unknown };
    return typeof b.type === 'string' ? (b.type.split('/').pop() ?? '') : '';
  } catch {
    return '';
  }
}

/**
 * 보내고 401이면 갱신 뒤 한 번 더. 갱신이 401로 거절되거나 다시 401이면 login, 갱신이 일시 장애면 unavailable.
 * 401이 아닌 응답은 read가 읽는다. 시간 초과(읽기 10초·쓰기 15초)는 본문을 다 읽을 때까지 세고, 읽지 않은 본문(401 포함)은 버린다
 * (읽지 않은 응답은 Chromium이 끝내지 않아 화면이 도는 동안 요청이 남는다, 2026-11-06 BOT-044 뒤처리)
 */
export async function authedCall<T>(
  o: { fetch: FetchLike; refresh: () => Promise<RefreshResult> },
  url: string,
  init: RequestInit,
  read: (r: Response) => Promise<T>,
): Promise<T | 'login' | 'unavailable'> {
  const UNAUTHORIZED = Symbol('401');
  const readOr401 = async (r: Response): Promise<T | typeof UNAUTHORIZED> => (r.status === 401 ? UNAUTHORIZED : read(r));
  const send = () => fetchOnce(o.fetch, url, { credentials: 'include', cache: 'no-store', ...init }, readOr401);
  const first = await send();
  if (first !== UNAUTHORIZED) return first as T;
  const refreshed = await o.refresh();
  if (refreshed === 'rejected') return 'login';
  if (refreshed !== 'ok') return 'unavailable';
  const second = await send();
  return second === UNAUTHORIZED ? 'login' : (second as T);
}
