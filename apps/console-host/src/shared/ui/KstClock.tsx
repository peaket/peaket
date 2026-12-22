// 위 상태 바의 KST 시계(d5 §3.3 '20:04:12 KST'). 1초마다 이 글자만 다시 그린다(셸·화면은 다시 그리지 않는다).
import { useEffect, useState } from 'react';
import { kstClockText } from '@/shared/lib/kst-input';

export function KstClock() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    // 초가 바뀌는 순간에 맞춘다(탭이 쉬었다 와도 다음 틱에 지금 시각이 된다)
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      setNow(Date.now());
      timer = setTimeout(tick, 1_000 - (Date.now() % 1_000));
    };
    timer = setTimeout(tick, 1_000 - (Date.now() % 1_000));
    return () => clearTimeout(timer);
  }, []);
  return <time dateTime={new Date(now).toISOString()}>{kstClockText(now)}</time>;
}
