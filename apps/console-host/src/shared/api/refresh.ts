// 관제 액세스 토큰 갱신(POST /v1/ops/auth/access-tokens, 토큰은 15분). 세션 읽기와 API의 401, 관제 흐름의 닫힘이 함께 쓴다.
// 같은 때 여러 곳이 불러도 요청은 하나이고, 탭 사이에서도 하나씩 보낸다. 겹쳐 보내면 같은 리프레시 토큰을 두 번 써 재사용 탐지에 걸릴 수 있다.
import { lastHumanInputAt, markSessionTouched } from '@/shared/lib/session-clock';
import { ensureConsoleApi } from './index';

/** unauthorized면 세션이 끝난 것이다(로그아웃·강제 종료·유휴·절대 만료). failed는 일시 장애이거나 사람 입력이 없어 보내지 않은 것이다 */
export type RefreshResult = 'ok' | 'unauthorized' | 'failed';

const REFRESH_LOCK = 'peaket.console.refresh';

let refreshing: Promise<RefreshResult> | undefined;
/** 이 탭이 마지막으로 갱신한 때. 0이면 아직 갱신하지 않았다 */
let lastRefreshAt = 0;

async function requestToken(): Promise<RefreshResult> {
  if (!ensureConsoleApi()) return 'failed';
  try {
    const { createOpsAuthAccessToken } = await import('@peaket/api-client/endpoints/ops');
    await createOpsAuthAccessToken();
    return 'ok';
  } catch (e) {
    return (e as { status?: number } | null)?.status === 401 ? 'unauthorized' : 'failed';
  }
}

async function refreshOnce(): Promise<RefreshResult> {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
  const result = await (locks ? locks.request(REFRESH_LOCK, requestToken) : requestToken());
  if (result === 'ok') {
    lastRefreshAt = Date.now();
    markSessionTouched(lastRefreshAt);
    setResting(false);
  }
  return result;
}

/** 사람이 한 일(누르기·[계속 사용]·비밀번호 바꾸기)에 쓴다 */
export function refreshOpsToken(): Promise<RefreshResult> {
  refreshing ??= refreshOnce().finally(() => {
    refreshing = undefined;
  });
  return refreshing;
}

/**
 * 스스로 도는 요청(주기 조회·관제 흐름)이 401을 받았을 때 쓴다. 지난 갱신 뒤 사람 입력이 없었으면 갱신하지 않는다:
 * 화면만 켜 둔 자리가 유휴 1시간을 늘리지 않게 한다(ADR-0079 결정 11·12). since는 그 요청을 보낸 때다. 그 뒤에 이미 갱신했으면 다시 보내기만 하면 된다
 */
export async function refreshIfActive(since = Number.POSITIVE_INFINITY): Promise<RefreshResult> {
  if (refreshing) return refreshing;
  if (lastRefreshAt >= since) return 'ok';
  if (lastHumanInputAt() > lastRefreshAt) return refreshOpsToken();
  setResting(true);
  return 'failed';
}

// 사람 입력이 없어 갱신을 쉬는 중인가. 셸이 '실시간 갱신을 쉬고 있습니다'를 보인다
let resting = false;
const restListeners = new Set<() => void>();

function setResting(next: boolean): void {
  if (resting === next) return;
  resting = next;
  for (const fn of [...restListeners]) fn();
}

export const isSessionResting = (): boolean => resting;

export function subscribeSessionResting(fn: () => void): () => void {
  restListeners.add(fn);
  return () => restListeners.delete(fn);
}

const UNAVAILABLE = 'refresh-unavailable';

/** 갱신을 하지 못했다. 세션이 끝난 것이 아니라 401로 던지지 않는다(화면은 '잠시 뒤 다시') */
export const refreshUnavailable = (): Error => Object.assign(new Error('관제 토큰을 갱신하지 못했다'), { status: 503, type: UNAVAILABLE });

export const isRefreshUnavailable = (e: unknown): boolean => typeof e === 'object' && e !== null && (e as { type?: unknown }).type === UNAVAILABLE;
