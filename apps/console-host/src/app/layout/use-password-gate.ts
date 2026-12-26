// 비밀번호를 바꿔야 하는 세션이면 콘솔을 가리고, 바꾸면 보던 화면을 돌려준다(ADR-0605).
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { isPasswordGateClosed, openPasswordGate, subscribePasswordGate } from '@/shared/api/password-gate';

export interface PasswordGate {
  mustChangePassword: boolean;
  /** 이 화면에서 막 바꿨다(화면을 옮기면 거둔다) */
  hasChanged: boolean;
  onChanged: () => void;
}

export function usePasswordGate(pathname: string): PasswordGate {
  const queryClient = useQueryClient();
  const mustChangePassword = useSyncExternalStore(subscribePasswordGate, isPasswordGateClosed, () => false);
  const [changedOn, setChangedOn] = useState<string | null>(null);
  useFocusReturn(mustChangePassword);
  // 로그아웃하거나 세션이 끝나 셸을 떠나면 다음 로그인을 막지 않게 연다
  useEffect(() => openPasswordGate, []);
  useEffect(() => setChangedOn((at) => (at === pathname ? at : null)), [pathname]);

  return {
    mustChangePassword,
    hasChanged: changedOn === pathname && !mustChangePassword,
    onChanged: () => {
      setChangedOn(pathname);
      openPasswordGate();
      // 닫힌 동안 거절된 조회를 다시 읽는다. 이미 그려 둔 값과 적던 글은 그대로다
      void queryClient.invalidateQueries();
    },
  };
}

const focusOn = (el: Element | null | undefined) => (el as HTMLElement | null | undefined)?.focus?.({ preventScroll: true });

/** 가리기 전에 초점이 있던 요소로 돌려준다. 그런 요소가 없었거나 사라졌으면 화면 제목으로 보낸다 */
function useFocusReturn(isHidden: boolean): void {
  const focused = useRef<Element | null>(null);
  // 가리고 나면 브라우저가 초점을 거두므로, 문이 닫힌 때 바로 적어 둔다
  useEffect(
    () =>
      subscribePasswordGate(() => {
        if (isPasswordGateClosed()) focused.current = document.activeElement;
      }),
    [],
  );
  useEffect(() => {
    if (!isHidden) return undefined;
    return () => {
      const before = focused.current;
      focused.current = null;
      if (before?.isConnected && before !== document.body) focusOn(before);
      else {
        const h1 = document.querySelector('main h1');
        if (h1 && !h1.hasAttribute('tabindex')) h1.setAttribute('tabindex', '-1');
        focusOn(h1);
      }
    };
  }, [isHidden]);
}
