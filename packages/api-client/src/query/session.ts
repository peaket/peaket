// 누가 로그인했는지가 바뀐 것을 이 탭과 다른 탭에 알린다(docs/frontend.md §3.1.1 '캐시 비우기', §5.14.4 4번).
// 서버 값 캐시(client.ts)가 듣고 앞 사람의 자료를 지운다. 첫 화면이 싣는 셸도 부르므로 TanStack Query를 가져오지 않는다.
// 'logout' 글자는 소비자 웹·대기실의 정리 루틴이 이미 쓰는 메시지라 그 루틴이 보낸 것도 여기서 듣는다.
const CHANNEL = 'peaket.session';
const LOGOUT = 'logout';

/** 이 탭이 확인한 사람(계정과 역할). undefined는 아직 확인하지 않은 것이다 */
let known: string | undefined;
const listeners = new Set<() => void>();
let channel: BroadcastChannel | undefined;

function changeTo(next: string | undefined): void {
  known = next;
  for (const listener of [...listeners]) listener();
}

/** 확인한 사람이 앞과 다르면 바뀐 것이다. 처음 확인한 것은 바뀐 것이 아니다 */
function meet(identity: string): void {
  if (known === undefined) known = identity;
  else if (known !== identity) changeTo(identity);
}

function openChannel(): BroadcastChannel | undefined {
  if (channel || typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return channel;
  channel = new BroadcastChannel(CHANNEL);
  channel.addEventListener('message', ({ data }: MessageEvent<unknown>) => {
    if (data === LOGOUT) changeTo(undefined);
    else if (typeof data === 'object' && data !== null && 'identity' in data && typeof data.identity === 'string') meet(data.identity);
  });
  return channel;
}

/**
 * 서버가 확인해 준 사람을 알린다. identity는 계정과 역할이 바뀌면 달라지는 글이다.
 * 로그아웃하지 않고 다른 탭에서 다른 계정으로 로그인한 때와, 쓰는 사이 역할이 바뀐 때를 잡는다
 */
export function confirmIdentity(identity: string): void {
  if (known === identity) return;
  meet(identity);
  openChannel()?.postMessage({ identity });
}

/** 다른 탭에만 세션이 끝난 것을 알린다. 이 탭은 문서를 새로 열어 떠날 때 쓴다(비우면 떠나는 사이 화면이 다시 물어 401을 받는다) */
export function endSessionInOtherTabs(): void {
  openChannel()?.postMessage(LOGOUT);
}

/** 앞 세션이 끝났거나 새로 로그인했다. 이 탭과 다른 탭이 앞 사람의 값을 버린다 */
export function endSessionInEveryTab(): void {
  changeTo(undefined);
  endSessionInOtherTabs();
}

/** 사람이나 역할이 바뀔 때마다 부른다. 돌려준 함수로 그만 듣는다 */
export function onIdentityChange(listener: () => void): () => void {
  openChannel();
  listeners.add(listener);
  return () => listeners.delete(listener);
}
