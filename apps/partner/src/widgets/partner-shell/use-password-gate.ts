'use client';
// 비밀번호를 바꿔야 하는 세션이면 콘솔을 가리고, 바꾸면 열려던 화면을 돌려준다(ADR-0519 결정 1).
// 처음부터 읽지 못한 화면은 새로 그리고, 쓰던 화면은 그대로 둔다. 그 판정은 shared/api/password-gate.ts가 한다.
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { enterPage, isPasswordGateClosed, openPasswordGate, subscribePasswordGate } from '@/shared/api/password-gate';

export interface PasswordGate {
  mustChangePassword: boolean;
  /** 화면을 새로 그려야 할 때마다 오른다(화면의 key) */
  pageNo: number;
  onChanged: () => void;
}

export function usePasswordGate(pathname: string, retryAccount: () => void): PasswordGate {
  const mustChangePassword = useSyncExternalStore(subscribePasswordGate, isPasswordGateClosed, () => false);
  const [pageNo, setPageNo] = useState(0);
  useFocusReturn(mustChangePassword);

  // 새 화면의 첫 읽기(useEffect)보다 먼저 알린다
  useLayoutEffect(() => enterPage(pathname), [pathname]);

  return {
    mustChangePassword,
    pageNo,
    onChanged: () => {
      if (openPasswordGate()) setPageNo((n) => n + 1);
      // 계정 값은 셸이 들고 있어 화면을 새로 그려도 다시 읽히지 않는다. 실패한 것만 다시 읽는다
      retryAccount();
    },
  };
}

/** 가리기 전에 초점이 있던 요소로 돌려준다. 그 요소가 사라졌으면 본문으로 보낸다 */
function useFocusReturn(isHidden: boolean): void {
  const focused = useRef<Element | null>(null);

  // 가리고 나면 브라우저가 초점을 거두므로, 문이 닫힌 때 바로 적어 둔다
  useEffect(() => subscribePasswordGate(() => {
    if (isPasswordGateClosed()) focused.current = document.activeElement;
  }), []);

  useEffect(() => {
    if (!isHidden) return;
    return () => {
      const target = focused.current?.isConnected ? focused.current : document.getElementById('main');
      focused.current = null;
      (target as HTMLElement | null)?.focus({ preventScroll: true });
    };
  }, [isHidden]);
}
