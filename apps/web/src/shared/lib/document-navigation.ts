// 전체 이동(문서를 새로 연다)과 클라이언트 이동 가르기(docs/frontend.md §2.7·§5.14.1, ADR-0455). 순수 함수다.
// 브라우저는 문서를 처음 연 주소의 CSP를 그 문서가 끝날 때까지 쓴다. 가려는 화면에 그 문서에 없던 권한(경로 표의 변형)이 필요하면 문서를 새로 연다.

export interface NavigationRule {
  /** 주소 틀. [이름]은 조각 하나 */
  pattern: string;
  /** 그 화면의 CSP 변형 이름 */
  needs: readonly string[];
}

/** 누른 링크의 값(원시 값만. DOM 사건에서 DocumentNavigation이 만든다) */
export interface LinkClick {
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  defaultPrevented: boolean;
  /** 절대 주소(anchor.href) */
  href: string;
  target: string | null;
  download: boolean;
  /** 화면이 이동을 스스로 맡는 링크(data-self-navigate) */
  selfNavigates?: boolean;
}

const segments = (path: string): string[] => path.replace(/\/+$/, '').split('/');
const isFixed = (segment: string): boolean => segment[0] !== '[';

/** 그 주소의 화면에 필요한 권한. 고정 조각이 많은 틀이 먼저고, 맞는 틀이 없으면 빈 목록 */
export function needsOf(pathname: string, rules: readonly NavigationRule[]): readonly string[] {
  const path = segments(pathname);
  let needs: readonly string[] = [];
  let most = -1;
  for (const rule of rules) {
    const pattern = segments(rule.pattern);
    const fixed = pattern.filter(isFixed).length;
    if (fixed > most && pattern.length === path.length && pattern.every((s, i) => (isFixed(s) ? s === path[i] : path[i]))) {
      needs = rule.needs;
      most = fixed;
    }
  }
  return needs;
}

/** 목표 화면의 권한 가운데 문서를 처음 연 주소에 없는 것이 있는가 */
export function needsDocumentNavigation(documentPath: string, targetPath: string, rules: readonly NavigationRule[]): boolean {
  const granted = needsOf(documentPath, rules);
  return needsOf(targetPath, rules).some((need) => !granted.includes(need));
}

/** 그 주소(상대 주소는 지금 화면에 맞춰 푼다)로 가려면 문서를 새로 열어야 하는가. 그러면 절대 주소, 아니면 null */
export function documentHref(href: string, documentUrl: string, currentUrl: string, rules: readonly NavigationRule[]): string | null {
  const from = new URL(currentUrl);
  let to: URL;
  try {
    to = new URL(href, from);
  } catch {
    return null;
  }
  // http(s)가 아닌 주소는 출처가 'null'이라 여기서 함께 걸러진다. 경로와 쿼리가 같으면 지금 화면 안의 조각(#) 이동이다
  if (to.origin !== from.origin || (to.pathname === from.pathname && to.search === from.search)) return null;
  return needsDocumentNavigation(new URL(documentUrl).pathname, to.pathname, rules) ? to.href : null;
}

/** 전체 이동해야 하는 클릭이면 그 절대 주소, 브라우저나 클라이언트 이동에 맡길 클릭이면 null */
export function documentNavigationHref(click: LinkClick, documentUrl: string, currentUrl: string, rules: readonly NavigationRule[]): string | null {
  if (click.button || click.metaKey || click.ctrlKey || click.shiftKey || click.altKey || click.defaultPrevented || click.download || click.selfNavigates) return null;
  if (click.target && click.target !== '_self') return null;
  return documentHref(click.href, documentUrl, currentUrl, rules);
}
