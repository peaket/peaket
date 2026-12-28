// 첫 그림 표시(F-03-6 FE-T29, docs/frontend.md §5.7): 보이는 위젯 자리가 모두 첫 값 또는 대체 카드를 그린 때 한 번 남긴다.
import { useEffect } from 'react';

export const READY_MARK = 'peaket:dashboard-ready';

function isReady(): boolean {
  const board = document.querySelector('[data-dashboard-board]');
  const slots = board ? [...board.querySelectorAll('[data-slot-state]')] : [];
  return slots.length > 0 && slots.every((s) => s.getAttribute('data-slot-state') !== 'loading');
}

export function DashboardReadySignal() {
  useEffect(() => {
    const observer = new MutationObserver(markOnce);
    function markOnce() {
      if (!isReady()) return;
      observer.disconnect();
      const at = performance.now();
      performance.mark(READY_MARK);
      performance.measure(READY_MARK, { start: 0, end: at });
    }
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-slot-state'] });
    markOnce();
    return () => observer.disconnect();
  }, []);
  return null;
}
