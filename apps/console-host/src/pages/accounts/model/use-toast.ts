// SCR-064 화면 아래에 잠깐 보이는 알림 하나. 새 알림이 오면 앞 알림을 바꾸고 시간을 처음부터 센다.
import { useCallback, useEffect, useRef, useState } from 'react';

const TOAST_MS = 6000;

export function useToast() {
  const [toast, setToast] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const notify = useCallback((text: string) => {
    clearTimeout(timer.current);
    setToast(text);
    timer.current = setTimeout(() => setToast(null), TOAST_MS);
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);

  return { toast, notify };
}
