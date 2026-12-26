// SCR-064 재인증 대화상자를 띄우고 토큰을 기다리는 약속. 초대와 계정 작업이 한 대화상자를 나눠 쓴다.
// 계정 작업대보다 오래 살아야 해서(기다리는 사이 고른 계정이 바뀔 수 있다) 화면이 든다.
import { useCallback, useEffect, useRef, useState } from 'react';

export function usePermissionReauth() {
  const [isOpen, setOpen] = useState(false);
  const [target, setTarget] = useState('관리 계정 작업');
  const waiting = useRef<((token: string | null) => void) | null>(null);

  /** 토큰을 받거나, 닫으면 null을 받는다 */
  const ask = useCallback(
    () =>
      new Promise<string | null>((resolve) => {
        waiting.current?.(null);
        waiting.current = resolve;
        setOpen(true);
      }),
    [],
  );
  const finish = (token: string | null) => {
    const resolve = waiting.current;
    waiting.current = null;
    setOpen(false);
    resolve?.(token);
  };
  // 화면을 떠나면 기다리던 재인증을 취소로 끝낸다
  useEffect(() => () => waiting.current?.(null), []);

  return { isOpen, target, setTarget, ask, finish };
}

export type PermissionReauth = ReturnType<typeof usePermissionReauth>;
