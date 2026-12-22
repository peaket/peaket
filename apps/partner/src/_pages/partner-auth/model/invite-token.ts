// 초대 메일 링크의 URL 조각 토큰(/invite#token=) 읽기(d5 §6.1 ④, docs/features/identity.md §6.1 'URL 조각의 비밀 처리').
// 화면이 열리면 한 번 읽고 바로 주소에서 지운다. 방문 기록·화면 공유·새로 고침에 토큰이 남지 않는다.
// 읽은 값은 부르는 부품의 메모리에만 둔다. 저장소에는 쓰지 않는다(ASVS v5.0.0-14.3.3).

/** 서버 계약의 초대 토큰 꼴(openapi AdminInvitationAcceptanceCreate.invitationToken) */
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

type AddressWindow = {
  location: Pick<Location, 'hash' | 'pathname' | 'search'>;
  history: Pick<History, 'state' | 'replaceState'>;
};

export type InviteLink =
  /** 주소에 token= 조각이 없다(직접 열었거나, 이미 지운 뒤 새로 고쳤거나, '본문으로 건너뛰기' 같은 다른 조각이다) */
  | { kind: 'none' }
  /** 조각은 있지만 토큰 꼴이 아니다(링크가 잘렸다) */
  | { kind: 'broken' }
  | { kind: 'token'; token: string };

const cleanAddress = (w: AddressWindow) => `${w.location.pathname}${w.location.search}`;

/** 조각의 토큰을 읽고, token= 조각이 있으면 값이 틀려도 주소에서 바로 지운다 */
export function takeInviteLink(w: AddressWindow): InviteLink {
  const value = new URLSearchParams(w.location.hash.replace(/^#/, '')).get('token');
  if (value === null) return { kind: 'none' };
  // 지금 기록 상태를 그대로 넘긴다. Next 라우터의 상태를 지우면 뒤로 가기가 화면을 통째로 다시 연다
  w.history.replaceState(w.history.state, '', cleanAddress(w));
  return TOKEN.test(value) ? { kind: 'token', token: value } : { kind: 'broken' };
}

/**
 * Next 라우터가 기억하는 주소에서도 조각을 지운다.
 * 라우터는 처음 연 주소를 조각까지 기억했다가 자기 상태가 바뀔 때 주소창에 다시 쓴다. 이 화면의 첫 효과는 라우터가 replaceState를
 * 감싸기 전에 돌아 라우터가 모르므로, 감싼 뒤(다음 할 일)에 상태 없이(null) 한 번 더 부른다. 상태를 넘기면 라우터가 자기 호출로 보고 지나친다.
 */
export function forgetInviteLinkInRouter(w: AddressWindow): void {
  if (w.location.hash === '') w.history.replaceState(null, '', cleanAddress(w));
}
