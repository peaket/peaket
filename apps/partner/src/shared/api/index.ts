// 파트너 콘솔의 API 클라이언트(docs/frontend.md §4.1, ADR-0196, ADR-0245).
// 화면 부품은 이 파일을 늦게 가져온다(await import). 첫 화면 JS에 실행부와 작업 서술 표가 들지 않게 한다.
// 예외: 첫 화면이 곧 게시판인 라이브 홈은 _pages/partner-home/model/home-request.ts가 첫 묶음에 실어
// 하이드레이션 전에 목록·할 일을 부른다(CIFIX-WB ⑤, 파트너 콘솔 첫 JS 예산 안).
// 401은 session-guard가 한 곳에서 다룬다: 사람 입력이 있었으면 갱신 한 번 뒤 다시 보내고, 세션이 끝났으면 로그인 화면으로 보낸다(ADR-0505).
// 403 password-change-required는 password-gate가 한 곳에서 알아채 콘솔 레이아웃이 비밀번호 바꾸기 카드를 띄운다(ADR-0519).
import { createApiClient, type ApiClient } from '@peaket/api-client';
import { PARTNER_API_ORIGIN } from '@/shared/config/origins';
import { lastHumanInputAt, markSessionTouched, onHumanInput, startActivityTracking } from '@/shared/lib/session-clock';
import { watchPasswordGate } from './password-gate';
import { guardSession, loginHrefFor, type RefreshResult } from './session-guard';

// 파트너 호스트의 작업만 든 표다. 다른 호스트의 작업을 쓰면 타입 검사가 막는다
export { PARTNER_OPERATIONS as OPERATIONS, parseRetryAfter } from '@peaket/api-client';

let client: ApiClient | null = null;

/** 갱신 요청 한도(쓰기 15초, §4.1). 잠금을 쥔 채 멈추면 다른 탭의 갱신까지 멈춘다 */
const REFRESH_TIMEOUT_MS = 15_000;
/** 탭 사이 갱신 잠금 이름. 같은 리프레시 토큰으로 두 탭이 갱신하면 재사용 탐지에 걸린다 */
const REFRESH_LOCK = 'peaket.partner.refresh';

/** 이 탭이 마지막으로 갱신한 때. 0이면 이 탭은 아직 갱신하지 않았다(문서를 연 것도 사람 동작이라 첫 401은 갱신해 본다) */
let lastRefreshAt = 0;
let waitingInput = false;

function markRefreshed(): void {
  lastRefreshAt = Date.now();
  markSessionTouched(lastRefreshAt);
}

function goLogin(): void {
  if (typeof window === 'undefined') return;
  window.location.replace(loginHrefFor(window.location.pathname, window.location.search));
}

async function refreshOnce(): Promise<RefreshResult> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), REFRESH_TIMEOUT_MS);
  try {
    const r = await fetch(`${PARTNER_API_ORIGIN}/v1/partner/auth/access-tokens`, { method: 'POST', credentials: 'include', cache: 'no-store', signal: ctrl.signal });
    if (r.ok) return 'ok';
    return r.status === 401 ? 'rejected' : 'unavailable';
  } catch {
    return 'unavailable';
  } finally {
    clearTimeout(timer);
  }
}

function refreshWithLock(): Promise<RefreshResult> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  return locks ? locks.request(REFRESH_LOCK, refreshOnce) : refreshOnce();
}

/**
 * 서버 세션을 지금 늘린다(유휴 경고의 [계속 사용], 사람 입력 뒤 미리 갱신). 거절이면 세션이 끝난 것이라 로그인 화면으로 보내고,
 * 일시 장애면 그대로 둔다(다음 입력이나 다음 401 때 다시 해 본다).
 */
export async function keepSessionAlive(): Promise<RefreshResult> {
  const r = await refreshWithLock();
  if (r === 'ok') markRefreshed();
  else if (r === 'rejected') goLogin();
  return r;
}

/** 브라우저 쪽 클라이언트 하나 */
export function partnerApi(): ApiClient {
  if (!client) {
    startActivityTracking();
    client = watchPasswordGate(
      guardSession(createApiClient({ baseUrls: { 'partner-api': PARTNER_API_ORIGIN } }), {
        refresh: refreshWithLock,
        humanActiveSinceRefresh: () => lastHumanInputAt() > lastRefreshAt,
        lastRefreshAt: () => lastRefreshAt,
        markRefreshed,
        onNextHumanInput: (fn) => {
          // 조회 주기마다 401이 와도 다음 입력 때 한 번만 해 본다
          if (waitingInput) return;
          waitingInput = true;
          const off = onHumanInput(() => {
            off();
            waitingInput = false;
            fn();
          });
        },
        goLogin,
      }),
    );
  }
  return client;
}
