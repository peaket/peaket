'use client';
// 권한(CSP 변형)이 더 필요한 화면으로 가는 링크는 문서를 새로 연다(docs/frontend.md §2.7, ADR-0455). LazyDocumentNavigation이 늦게 불러온다.
// 캡처 단계에서 먼저 보고 막는다: Next.js Link는 defaultPrevented면 스스로 이동하지 않고, 링크의 다른 onClick은 그대로 돈다.
import type { NavigationRule } from '@/shared/lib/document-navigation';
import { lacksNeeds, rememberDocument, rememberedHref } from '@/shared/lib/document-navigator';

/** 문서를 처음 연 주소. 이 코드를 받기 전에 클라이언트 이동을 했으면 location은 이미 바뀌어 있어 브라우저의 탐색 기록을 읽는다 */
function openedUrl(): string {
  const name = performance.getEntriesByType('navigation')[0]?.name;
  return name?.startsWith(`${location.origin}/`) ? name : location.href;
}

/** 뒤로·앞으로 가기는 막을 수 없다. 옮겨 온 화면에 권한이 모자라면 그 주소로 문서를 다시 읽는다(새 문서는 그 권한을 가져 되풀이되지 않는다) */
function reloadIfLacking(): void {
  if (lacksNeeds(location.href)) location.reload();
}

/** 문서를 처음 연 주소를 기억하고, 그 뒤의 링크 클릭과 뒤로·앞으로 가기를 가른다. 문서마다 한 번만 부른다 */
export function watchDocumentNavigation(rules: readonly NavigationRule[]): void {
  rememberDocument(openedUrl(), rules);
  const onClick = (e: MouseEvent) => {
    const a = e.target instanceof Element && e.target.closest('a');
    // SVG 안의 a는 href가 글자가 아니다
    if (!(a instanceof HTMLAnchorElement) || !a.href) return;
    const { button, metaKey, ctrlKey, shiftKey, altKey, defaultPrevented } = e;
    const url = rememberedHref(
      { button, metaKey, ctrlKey, shiftKey, altKey, defaultPrevented, href: a.href, target: a.target, download: a.hasAttribute('download'), selfNavigates: a.hasAttribute('data-self-navigate') },
      location.href,
    );
    if (!url) return;
    e.preventDefault();
    location.assign(url);
  };
  window.addEventListener('click', onClick, { capture: true });
  window.addEventListener('popstate', reloadIfLacking);
  // 이 코드를 받기 전에 이미 옮겨 왔을 수 있다
  reloadIfLacking();
}
