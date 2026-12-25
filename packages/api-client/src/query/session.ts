// 누가 로그인했는지가 바뀐 것을 이 탭과 다른 탭에 알린다(docs/frontend.md §3.1.1 '캐시 비우기', §5.14.4 4번).
// 서버 값 캐시(client.ts)가 듣고 앞 사람의 자료를 지운다. 첫 화면이 싣는 셸도 부르므로 TanStack Query를 가져오지 않는다.
// 'logout' 글자는 소비자 웹·대기실의 정리 루틴이 이미 쓰는 메시지라 그 루틴이 보낸 것도 여기서 듣는다.
const CHANNEL = 'peaket.session';
const LOGOUT = 'logout';

/** 이 탭이 확인한 사람(계정과 역할). undefined는 아직 확인하지 않은 것이다 */
let known: string | undefined;
const listeners = new Set<() => void>();
let channel: BroadcastChannel | undefined;
/** 사람이 바뀐 횟수. 화면을 새로 그릴 열쇠로 쓴다(use-identity-epoch.ts) */
let epoch = 0;

function changeTo(next: string | undefined): void {
  known = next;
  epoch += 1;
  for (const listener of [...listeners]) listener();
}

/** 뒤로 가기로 되살아난 문서는 멈춰 있는 동안의 알림을 듣지 못했다. 누구인지부터 다시 묻게 한다 */
function forgetWhenRestored(e: PageTransitionEvent): void {
  if (e.persisted) changeTo(undefined);
}

function openChannel(): BroadcastChannel | undefined {
  if (channel || typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return channel;
  window.addEventListener?.('pageshow', forgetWhenRestored);
  channel = new BroadcastChannel(CHANNEL);
  channel.addEventListener('message', ({ data }: MessageEvent<unknown>) => {
    if (data === LOGOUT) changeTo(undefined);
    else if (typeof data === 'object' && data !== null && 'identity' in data && typeof data.identity === 'string') {
      // 이 탭이 누구의 값인지 아직 확인하지 못했으면, 받아 둔 것이 다른 사람의 것일 수 있어 버린다
      if (known !== data.identity) changeTo(data.identity);
    }
  });
  return channel;
}

/**
 * 서버가 확인해 준 사람을 알린다. identity는 계정과 역할이 바뀌면 달라지는 글이다.
 * 로그아웃하지 않고 다른 탭에서 다른 계정으로 로그인한 때와, 쓰는 사이 역할이 바뀐 때를 잡는다
 */
export function confirmIdentity(identity: string): void {
  if (known === identity) return;
  // 이 탭이 처음 확인한 것은 바뀐 것이 아니다. 그 사이 다른 탭에서 바뀌었으면 알림으로 이미 알았다
  if (known === undefined) known = identity;
  else changeTo(identity);
  openChannel()?.postMessage({ identity });
}

/** 다른 탭에만 세션이 끝난 것을 알린다. 이 탭은 문서를 새로 열어 떠날 때 쓴다(비우면 떠나는 사이 화면이 다시 물어 401을 받는다) */
export function endSessionInOtherTabs(): void {
  openChannel()?.postMessage(LOGOUT);
}

/** 로그아웃했다. 이 탭과 다른 탭이 앞 사람의 값을 버린다 */
export function endSessionInEveryTab(): void {
  forgetSession();
  endSessionInOtherTabs();
}

/**
 * 새로 로그인했다. 이 탭이 앞 사람의 값을 버린다. 다른 탭에는 알리지 않는다: 셸이 곧 confirmIdentity로 누구인지 알리고,
 * 같은 사람이 다시 로그인한 것이면 다른 탭이 쓰던 글을 잃지 않는다
 */
export function forgetSession(): void {
  changeTo(undefined);
}

/** 사람이 바뀔 때마다 커지는 수 */
export const identityEpoch = (): number => epoch;

/** 사람이나 역할이 바뀔 때마다 부른다. 돌려준 함수로 그만 듣는다 */
export function onIdentityChange(listener: () => void): () => void {
  openChannel();
  listeners.add(listener);
  return () => listeners.delete(listener);
}
