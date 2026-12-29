import { useEffect, useState, type RefObject } from 'react';

/** 라이트·다크(.pk의 class)가 바뀔 때마다 오르는 수. 캔버스는 CSS 변수를 스스로 다시 읽지 못해, 이 수가 바뀌면 다시 그린다 */
export function useThemeTick(canvas: RefObject<HTMLCanvasElement | null>, isDrawn: boolean): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const root = isDrawn ? canvas.current?.closest('.pk') : null;
    if (!root) return undefined;
    const observer = new MutationObserver(() => setTick((n) => n + 1));
    observer.observe(root, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, [canvas, isDrawn]);
  return tick;
}
