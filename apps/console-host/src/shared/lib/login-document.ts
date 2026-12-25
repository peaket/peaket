// 로그인 문서만 사람 확인 도구의 외부 출처를 여는 CSP를 받는다(docs/frontend.md §5.14.1 [C 관제 콘솔] '+' 줄, ADR-0590).
// CSP는 문서를 열 때 정해지므로, 앱 안 이동으로는 권한이 바뀌지 않는다. 그래서 로그인 화면에 들어올 때와 나갈 때 문서를 새로 연다.

export const LOGIN_PATH = '/login';

let openedPath: string | null = null;

/** 앱이 시작할 때 한 번 부른다: 이 문서를 연 주소를 기억한다 */
export function rememberOpenedPath(): void {
  openedPath ??= window.location.pathname;
}

/** 다른 화면의 문서에서 앱 안 이동으로 로그인 화면에 왔는가 */
export const isForeignDocument = (): boolean => openedPath !== null && openedPath !== LOGIN_PATH;

/** 문서를 새로 연다(로그인 화면은 뒤로 가기에 남기지 않는다) */
export const openDocument = (href: string): void => window.location.replace(href);
