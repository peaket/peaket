// SCR-064 대화상자 안에 보이는 쓰기의 오류. 기다리는 사이 고른 계정이 목록에서 사라져 대화상자가 닫혔으면 알림으로 보인다(실패를 모르고 지나가지 않게).
import { useEffect, useRef, useState } from 'react';

export function useWriteError(notify: (text: string) => void) {
  const [error, setError] = useState<string | null>(null);
  const isShown = useRef(false);
  useEffect(() => {
    isShown.current = true;
    return () => {
      isShown.current = false;
    };
  }, []);

  return {
    error,
    clearError: () => setError(null),
    showError: (text: string) => (isShown.current ? setError(text) : notify(text)),
  };
}
