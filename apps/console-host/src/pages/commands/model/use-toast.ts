// SCR-030 화면 아래에 잠깐 뜨는 안내 한 줄. 새 안내가 오면 앞의 것을 갈고 시간을 다시 센다.
import { useCallback, useEffect, useRef, useState } from 'react';

const TOAST_MS = 5_000;

export function useToast() {
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const notify = useCallback((text: string) => {
    clearTimeout(toastTimer.current);
    setToast(text);
    toastTimer.current = setTimeout(() => setToast(null), TOAST_MS);
  }, []);
  useEffect(() => () => clearTimeout(toastTimer.current), []);

  return { toast, notify };
}
