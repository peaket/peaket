// SCR-002 회차를 그 자리에서 바꾸기(ADR-0500). 순수 함수와 받기 조정기만 둔다(node --test가 바로 부른다).
// 같은 탭의 칩 누르기는 페이지를 옮기지 않고 고른 회차의 공개 요약을 받아 회차 값만 바꾼다. 주소는 replaceState로 고른 회차 주소가 된다.

/** 접두를 붙일 로케일(한국어·없음은 접두 없음, catalog.ts localePath와 같다, ADR-0060 결정 3) */
const prefixOf = (locale?: string): string => (locale && locale !== 'ko' ? `/${locale}` : '');

/** 회차 상세 주소(로케일 접두 포함) */
export function roundPath(eventId: string, locale?: string): string {
  return `${prefixOf(locale)}/events/${encodeURIComponent(eventId)}`;
}

/** 로그인·가입을 마치고 돌아올 주소 */
export function loginHrefOf(path: string, locale?: string): string {
  return `${prefixOf(locale)}/login?next=${encodeURIComponent(path)}`;
}

export function signupHrefOf(path: string): string {
  return `/signup/consent?next=${encodeURIComponent(path)}`;
}

/** 문서 제목의 회차 일시만 바꾼다('공연 · 12/25(금) 19:00 · PEAKET'). 앞 일시가 제목에 없으면 그대로 둔다 */
export function swappedTitle(title: string, fromLabel: string, toLabel: string): string {
  const at = title.indexOf(fromLabel);
  return at < 0 || fromLabel === '' ? title : title.slice(0, at) + toLabel + title.slice(at + fromLabel.length);
}

/** 같은 탭에서 그 자리 바꾸기를 할 누르기인가: 왼쪽 버튼, 보조 키 없음(보조 키·가운데 누르기는 새 탭·새 창 이동 그대로) */
export function isPlainClick(e: { button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; defaultPrevented: boolean }): boolean {
  return e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && !e.defaultPrevented;
}

/** 받기 결과: 받음 · 그 회차가 없거나 판매 중지(404·410) · 그 밖의 실패(보통 이동으로 넘긴다) */
export type RoundFetch<T> = { kind: 'ok'; detail: T } | { kind: 'unavailable' } | { kind: 'failed' };

export interface RoundLoaderDeps<T> {
  /** 회차 공개 요약을 받아 화면 값으로 바꾼다. HTTP 상태가 있는 오류는 status로 던진다 */
  fetchDetail: (eventId: string, signal: AbortSignal) => Promise<T | undefined>;
  /** 시간 초과(ms). ADR-0500 결정 5의 5초 [가정] */
  timeoutMs?: number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (id: unknown) => void;
}

function statusOf(e: unknown): number | undefined {
  const s = typeof e === 'object' && e !== null ? (e as { status?: unknown }).status : undefined;
  return typeof s === 'number' ? s : undefined;
}

/**
 * 회차 요약 받기 조정기: 회차마다 한 번만 받아 두고(미리 받기와 고르기가 같은 요청을 나눈다), 고르기는 마지막 것만 알린다.
 * - prefetch(id): 결과를 기다리지 않는다. 실패한 받기는 캐시에서 지워 다음 고르기가 다시 받는다
 * - select(id): 그 회차 결과. 그 사이 다른 회차를 고르면 앞 고르기는 'stale'로 끝난다(화면은 버린다)
 */
export function createRoundLoader<T>(deps: RoundLoaderDeps<T>) {
  const timeoutMs = deps.timeoutMs ?? 5_000;
  const setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = deps.clearTimer ?? ((id) => clearTimeout(id as ReturnType<typeof setTimeout>));
  const cache = new Map<string, Promise<RoundFetch<T>>>();
  let latest = 0;

  function load(eventId: string): Promise<RoundFetch<T>> {
    const hit = cache.get(eventId);
    if (hit) return hit;
    const ctrl = new AbortController();
    const p = new Promise<RoundFetch<T>>((resolve) => {
      const timer = setTimer(() => {
        ctrl.abort();
        resolve({ kind: 'failed' });
      }, timeoutMs);
      deps.fetchDetail(eventId, ctrl.signal).then(
        (detail) => {
          clearTimer(timer);
          resolve(detail === undefined ? { kind: 'unavailable' } : { kind: 'ok', detail });
        },
        (e: unknown) => {
          clearTimer(timer);
          const s = statusOf(e);
          resolve(s === 404 || s === 410 ? { kind: 'unavailable' } : { kind: 'failed' });
        },
      );
    });
    cache.set(eventId, p);
    // 실패는 남기지 않는다(다음에 다시 받는다). 받은 값·없음은 이 화면 동안 그대로 쓴다(공개 CDN도 300초 캐시)
    void p.then((r) => {
      if (r.kind === 'failed' && cache.get(eventId) === p) cache.delete(eventId);
    });
    return p;
  }

  return {
    prefetch(eventId: string): void {
      void load(eventId);
    },
    async select(eventId: string): Promise<RoundFetch<T> | { kind: 'stale' }> {
      const mine = ++latest;
      const r = await load(eventId);
      return mine === latest ? r : { kind: 'stale' };
    },
    /** 처음 그린 회차는 서버 값이 있으니 받지 않는다 */
    seed(eventId: string, detail: T): void {
      cache.set(eventId, Promise.resolve({ kind: 'ok', detail }));
    },
  };
}
