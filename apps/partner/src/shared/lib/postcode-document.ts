'use client';
// 주소 검색 권한이 있는 문서로 여는 일(ADR-0507 결정 5, ADR-0455).
// 브라우저는 문서를 처음 연 주소의 CSP를 끝까지 쓴다. 다른 화면의 문서에서 두 화면으로 옮겨 오면(뒤로 가기, 로그인 뒤 이동) 검색 스크립트가 막히므로 한 번만 문서를 다시 연다.
import { useEffect } from 'react';
import { isPostcodePath } from '../config/postcode-paths.ts';

/** 다시 열었다는 표시. 바르게 열리면 지운다. 남아 있으면 다시 열어도 소용없던 것이라 되풀이하지 않는다 */
const REOPENED_KEY = 'peaket.partner.postcode-reopened';

export function needsNewDocument(openedPath: string, path: string): boolean {
  return isPostcodePath(path) && !isPostcodePath(openedPath);
}

/** 이 문서를 처음 연 주소의 경로. 이동 기록이 없으면 undefined */
function openedPathOf(win: Window): string | undefined {
  const entry = win.performance.getEntriesByType('navigation')[0];
  return entry ? new URL(entry.name).pathname : undefined;
}

/** 필요하면 문서를 다시 열고 true를 돌려준다. 저장소를 못 쓰면 되풀이를 막을 수 없어 다시 열지 않는다 */
export function reopenForPostcode(win: Window): boolean {
  try {
    const opened = openedPathOf(win);
    if (opened === undefined) return false;
    if (!needsNewDocument(opened, win.location.pathname)) {
      win.sessionStorage.removeItem(REOPENED_KEY);
      return false;
    }
    if (win.sessionStorage.getItem(REOPENED_KEY) !== null) return false;
    win.sessionStorage.setItem(REOPENED_KEY, '1');
    win.location.reload();
    return true;
  } catch {
    return false;
  }
}

/** 두 화면이 붙을 때 한 번 본다 */
export function usePostcodeDocument(): void {
  useEffect(() => {
    reopenForPostcode(window);
  }, []);
}
