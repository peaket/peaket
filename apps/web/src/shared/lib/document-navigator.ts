// 이 문서를 처음 연 주소와 규칙을 기억하고, 링크 클릭과 링크가 아닌 이동(router.push)에 같은 판정을 쓴다(docs/frontend.md §2.7, ADR-0455).
// 기억은 모듈 상태다: 문서를 새로 열면 모듈도 새로 실려 저절로 비워진다.
import { documentHref, documentNavigationHref, type LinkClick, type NavigationRule } from './document-navigation';

let opened: { url: string; rules: readonly NavigationRule[] } | undefined;

/** 문서를 처음 연 주소와 규칙을 기억한다. 문서마다 처음 부른 값만 쓴다 */
export function rememberDocument(documentUrl: string, rules: readonly NavigationRule[]): void {
  opened ??= { url: documentUrl, rules };
}

/** 이 클릭이 문서를 새로 열어야 하면 그 절대 주소. 기억한 문서가 없으면 null */
export function rememberedHref(click: LinkClick, currentUrl: string): string | null {
  return opened ? documentNavigationHref(click, opened.url, currentUrl, opened.rules) : null;
}

/** 그 주소의 화면에 이 문서의 권한이 모자라는가(뒤로·앞으로 가기로 이미 옮겨 온 화면을 볼 때). 기억한 문서가 없거나 다른 출처면 false */
export function lacksNeeds(url: string): boolean {
  return !!opened && documentHref(url, opened.url, opened.url, opened.rules) !== null;
}

/** 코드로 옮길 때 router.push 대신 쓴다: 권한이 더 필요한 화면이면 문서를 새로 열고(assign), 아니면 push에 맡긴다 */
export function openHref(href: string, push: (href: string) => void, o: { assign?: (url: string) => void; currentUrl?: string } = {}): void {
  const url = opened && documentHref(href, opened.url, o.currentUrl ?? location.href, opened.rules);
  if (!url) push(href);
  else if (o.assign) o.assign(url);
  else location.assign(url);
}
