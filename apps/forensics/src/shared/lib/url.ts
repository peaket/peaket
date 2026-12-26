// 주소의 검색 값(?state=·?theme=)을 읽고 바꾼다. 라우터 없이 history API만 쓴다(한 페이지 데모).
import { useSyncExternalStore } from 'react';

// 같은 탭에서 history.pushState를 부르면 popstate가 오지 않는다.
// 그래서 값을 바꾼 쪽이 직접 이 사건을 쏘아 구독자에게 알린다.
const EVENT = 'peaket:search';

function subscribe(cb: () => void) {
  window.addEventListener('popstate', cb);
  window.addEventListener(EVENT, cb);
  return () => {
    window.removeEventListener('popstate', cb);
    window.removeEventListener(EVENT, cb);
  };
}

/** 주소의 검색 문자열. 뒤로·앞으로 가기(popstate)와 goState가 모두 같은 값으로 다시 그리게 한다 */
export function useSearch(): string {
  return useSyncExternalStore(subscribe, () => window.location.search, () => '');
}

/** ?state=를 바꾼다(다른 검색 값은 남긴다). undefined면 지워 기본 상태로 */
export function goState(state: string | undefined) {
  const params = new URLSearchParams(window.location.search);
  if (state === undefined) params.delete('state');
  else params.set('state', state);
  const q = params.toString();
  window.history.pushState(null, '', q ? `?${q}` : window.location.pathname);
  window.dispatchEvent(new Event(EVENT));
}
