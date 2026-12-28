// 남은 시간 글이 화면을 열어 둔 동안에도 맞도록 1분마다 바뀌는 지금 시각. 서버를 다시 부르지는 않는다.
import { useEffect, useState } from 'react';

const TICK_MS = 60_000;

export function useNowIso(): string {
  const [now, setNow] = useState(() => new Date().toISOString());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date().toISOString()), TICK_MS);
    return () => clearInterval(timer);
  }, []);
  return now;
}
