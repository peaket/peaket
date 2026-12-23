// 저장하지 않은 것이 있을 때 앱 안 이동을 먼저 묻는 화면이 쓴다. 앱 안 이동에는 beforeunload가 없다(ADR-0264 결정 32).

/** 이 창에서 같은 출처로 옮기는 링크 누르기인가(새 탭·수정 키·내려받기·다른 출처는 아니다) */
export function sameTabLink(e: MouseEvent): HTMLAnchorElement | null {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return null;
  const a = e.target instanceof Element ? e.target.closest('a[href]') : null;
  if (!(a instanceof HTMLAnchorElement) || a.hasAttribute('download') || (a.target !== '' && a.target !== '_self')) return null;
  const to = new URL(a.href, location.href);
  if (to.origin !== location.origin) return null;
  // 같은 화면 안의 자리 옮기기(#)는 떠나기가 아니다
  if (to.pathname === location.pathname && to.search === location.search && to.hash !== '') return null;
  return a;
}
