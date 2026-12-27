// 템플릿 승인의 재인증(act APPROVAL)을 묻고 토큰을 기다린다. 창을 닫으면 null이다.
import { useCallback, useRef, useState } from 'react';

export function useApprovalReauth() {
  const [isOpen, setOpen] = useState(false);
  const waiting = useRef<((token: string | null) => void) | null>(null);

  const ask = useCallback(
    () =>
      new Promise<string | null>((resolve) => {
        waiting.current = resolve;
        setOpen(true);
      }),
    [],
  );
  const settle = (token: string | null) => {
    waiting.current?.(token);
    waiting.current = null;
    setOpen(false);
  };

  return { isOpen, ask, settle };
}
