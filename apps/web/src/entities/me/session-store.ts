// 팬 세션 가게(ADR-0202 결정 2). 받는 방법은 밖에서 넣는다(session.ts가 api-client를 늦게 가져와 넣고, 시험은 대역을 넣는다).
// - 처음 듣기 시작할 때 한 번 받는다(문서마다 한 번. 개발 모드 StrictMode의 두 번 구독도 한 번이다)
// - 그 첫 받기는 다음 작업으로 미룬다(docs/frontend.md §5.8 '첫 화면을 붙이는 작업을 짧게 둔다' ③). 그 사이 다시 받기가 시작했으면 보내지 않는다.
//   첫 구독을 떼도, 듣는 이가 없어도 취소하지 않는다: started는 켜진 채라 취소하면 그 뒤에 구독한 부품이 loading에 머문다
// - 401(갱신 뒤에도)이면 비로그인, 그 밖의 실패는 모름. API 출처가 없으면 비로그인
// - 모름이면 조금 쉬었다가 몇 번 더 묻는다. 서버가 잠깐 바빴다고(429·503) 로그인한 사람을 그 문서 내내 로그인 전으로 보이지 않게 한다
// - 다시 받기(본인확인 뒤·페이지 보관에서 돌아옴)는 받는 동안 지금 값을 그대로 두고, 늦게 온 앞선 답은 버린다(세대 번호)
import { toMember, type FanAccountSummaryLike, type FanSession } from './session-model.ts';

export interface FanSessionDeps {
  apiAvailable: () => boolean;
  fetchMe: () => Promise<FanAccountSummaryLike>;
  isUnauthorized: (e: unknown) => boolean;
  /** 모름 뒤 다시 묻기까지 쉬는 시간들(ms). 다 쓰면 그만둔다 */
  retryDelaysMs?: readonly number[];
}

const RETRY_DELAYS_MS = [1_000, 3_000, 8_000] as const;

export function createFanSessionStore(deps: FanSessionDeps) {
  let current: FanSession = { status: 'loading' };
  let started = false;
  let generation = 0;
  const listeners = new Set<() => void>();

  const set = (next: FanSession) => {
    current = next;
    for (const l of listeners) l();
  };

  async function load(retries: readonly number[] = deps.retryDelaysMs ?? RETRY_DELAYS_MS): Promise<void> {
    const mine = ++generation;
    if (!deps.apiAvailable()) {
      set({ status: 'guest' });
      return;
    }
    try {
      const me = await deps.fetchMe();
      if (mine === generation) set({ status: 'member', me: toMember(me) });
    } catch (e) {
      if (mine !== generation) return;
      if (deps.isUnauthorized(e)) return set({ status: 'guest' });
      // 다시 받다가 실패한 것이면 이미 아는 로그인 상태를 지우지 않는다
      if (current.status !== 'member') set({ status: 'unknown' });
      const [delay, ...rest] = retries;
      if (delay === undefined) return;
      setTimeout(() => {
        if (mine === generation) void load(rest);
      }, delay);
    }
  }

  /** 듣기만 한다(받기를 시작하지 않는다) */
  const listen = (l: () => void): (() => void) => {
    listeners.add(l);
    return () => listeners.delete(l);
  };

  return {
    get: (): FanSession => current,
    listen,
    /** 듣기 시작하면서 아직 받지 않았으면 받는다 */
    subscribe(l: () => void): () => void {
      const off = listen(l);
      if (!started) {
        started = true;
        setTimeout(() => {
          if (generation === 0) void load();
        });
      }
      return off;
    },
    /** 다시 받는다(받기를 시작하지 않았어도) */
    refresh(): Promise<void> {
      started = true;
      return load();
    },
    /** 이미 받기 시작했을 때만 다시 받는다(페이지 보관에서 돌아온 때) */
    refreshIfStarted(): Promise<void> {
      return started ? load() : Promise.resolve();
    },
  };
}
