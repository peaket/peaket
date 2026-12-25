// 화면 앱의 서버 값 캐시(TanStack Query) 기본값(docs/frontend.md §3.1.1, ADR-0600). 세 앱(소비자 웹·파트너·관제)이 같은 값을 쓴다.
// - 다시 보내기는 api-client의 send 한 곳만 한다(§4.1 '자동 재시도'). 여기서도 다시 보내면 횟수가 곱해지고, 요청마다의 기다림 상한과 분당 예산이 뜻을 잃는다.
// - 서버가 '이때 다시 오라'(Retry-After)고 한 동안에는 창 초점·재연결·다시 그리기 때문에 저절로 묻지 않는다. 사람이 누른 [다시 시도]는 보낸다.
// - 캐시는 메모리에만 둔다. 저장소에 남기는 부속(persist)은 린트가 막는다(§3.12).
import { QueryClient, notifyManager } from '@tanstack/react-query';
import { parseRetryAfter } from '../retry';
import { onIdentityChange } from './session';

/** 이 파일이 질의에서 보는 칸(질의의 형 인자와 상관없이 받는다) */
interface QueryView {
  queryHash: string;
  state: { status: string; error: unknown; errorUpdatedAt: number; dataUpdateCount: number; errorUpdateCount: number };
}

/** 오류가 알려 준 '다시 올 때'까지의 시간(ms). ApiError의 retryAfter·date 칸을 모양으로 읽는다 */
function retryAfterOf(query: QueryView): number {
  const { error, errorUpdatedAt, status } = query.state;
  if (status !== 'error' || typeof error !== 'object' || error === null) return 0;
  const { retryAfter, date } = error as { retryAfter?: unknown; date?: unknown };
  return parseRetryAfter(typeof retryAfter === 'string' ? retryAfter : null, errorUpdatedAt, typeof date === 'string' ? date : null) ?? 0;
}

const isAskable = (query: QueryView): boolean => Date.now() >= query.state.errorUpdatedAt + retryAfterOf(query);

/** 서버가 거절로 답했다(4xx). 창을 오가는 것만으로 답이 달라지지 않는다 */
function isRefused({ state }: QueryView): boolean {
  if (state.status !== 'error') return false;
  const { status } = (state.error ?? {}) as { status?: unknown };
  return typeof status === 'number' && status >= 400 && status < 500;
}

const isAskableUnprompted = (query: QueryView): boolean => isAskable(query) && !isRefused(query);

/**
 * 자료 성격별 신선도(docs/frontend.md §3.1.1 표). 질의를 정할 때 펼쳐 넣는다: queryOptions({ …, ...FRESHNESS.session }).
 * 값은 모두 [가정]이다
 */
export const FRESHNESS = {
  /** 공개 자료(후기·공연 요약). CDN이 들고 있는 60초 안에 다시 물어도 같은 답이다. 온세일 때 창을 오갈 때마다 묻지 않는다 */
  publicContent: { staleTime: 60_000, refetchOnWindowFocus: false, refetchOnReconnect: false },
  /** 내 계정·우리 회사 자료(목록·설정·프로필) */
  account: { staleTime: 30_000 },
  /** 누구이고 무슨 역할인지. 함께 열리는 셸과 화면은 나눠 쓰고, 화면을 옮기면 다시 읽는다. 권한은 서버가 요청마다 본다 */
  session: { staleTime: 5_000 },
  /** 돈·좌석·자격처럼 지금 값으로 정해야 하는 것. 화면을 떠나면 버리고, 열 때마다 새로 묻는다 */
  decision: { staleTime: 0, gcTime: 0, refetchOnWindowFocus: false, refetchOnReconnect: false },
  /** 앱을 다시 낼 때만 바뀌는 것(은행·코드 목록) */
  fixed: { staleTime: Infinity },
} as const;

const POLL_SPREAD = 0.2;
/** 탭마다 다른 값. 같은 때 연 탭들이 같은 때 묻지 않게 한다 */
const PAGE_SEED = Math.random();

/** 같은 글에는 늘 같은 0~1 값(FNV-1a). 다시 그릴 때마다 주기가 달라지면 타이머가 처음부터 다시 돌아 영영 묻지 못한다 */
function steadyFraction(text: string): number {
  let hash = 2_166_136_261;
  for (let i = 0; i < text.length; i += 1) hash = Math.imul(hash ^ text.charCodeAt(i), 16_777_619);
  return (hash >>> 0) / 2 ** 32;
}

/**
 * 주기 조회의 refetchInterval(§5.9). 주기에 ±20%를 흩고, 서버가 준 Retry-After가 더 길면 그 값에 0~20%를 더해 기다린다.
 * 숨긴 탭은 묻지 않고(TanStack Query 기본값), 다시 보이면 낡은 값만 바로 한 번 묻는다
 */
export function pollEvery(intervalMs: number): (query: QueryView) => number {
  return (query) => {
    const { dataUpdateCount, errorUpdateCount } = query.state;
    const fraction = steadyFraction(`${PAGE_SEED}:${query.queryHash}:${dataUpdateCount}:${errorUpdateCount}`);
    const spread = intervalMs * (1 - POLL_SPREAD + 2 * POLL_SPREAD * fraction);
    const floor = retryAfterOf(query) * (1 + POLL_SPREAD * fraction);
    return Math.round(Math.max(spread, floor));
  };
}

/** 모든 서버 값을 지운다. 가고 있던 요청은 끊고, 그 값을 그리던 화면도 '받는 중'으로 돌아간다 */
export function clearQueryCache(client: QueryClient): void {
  for (const query of client.getQueryCache().getAll()) query.reset();
  client.clear();
}

/**
 * 앱의 QueryClient를 만든다. 브라우저에서는 문서에 하나, 서버에서 그릴 때는 요청마다 새로 만든다(한 사람의 값이 다음 사람의 HTML에 섞이지 않게).
 * 로그아웃하거나 계정·역할이 바뀌면 스스로 비운다
 */
export function createQueryClient(): QueryClient {
  // 답이 온 그 차례에 그린다. 기본값(setTimeout 0)은 화면마다 한 박자씩 늦는다
  notifyManager.setScheduler(queueMicrotask);
  const client = new QueryClient({
    defaultOptions: {
      queries: {
        ...FRESHNESS.account,
        retry: false,
        // 연결이 없으면 멈춰 기다리지 않고 바로 실패를 보인다(재연결하면 다시 묻는다)
        networkMode: 'offlineFirst',
        retryOnMount: isAskable,
        refetchOnWindowFocus: isAskableUnprompted,
        refetchOnReconnect: isAskableUnprompted,
      },
      mutations: {
        retry: false,
        // 오프라인에서 누른 쓰기를 모아 두었다가 나중에 저절로 보내지 않는다
        networkMode: 'always',
        // 쓰기 본문(비밀번호·계좌 등)을 끝난 뒤에 들고 있지 않는다
        gcTime: 0,
      },
    },
  });
  if (typeof window !== 'undefined') onIdentityChange(() => clearQueryCache(client));
  return client;
}
