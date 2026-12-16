// 배치: 휴대폰 768 미만 · 태블릿 768~1279 · 데스크톱 1280 이상(SEED 중단점, d5 §3.9). xl 1440부터 오른쪽 패널을 보드 폭(460)으로 둔다.
import { useSyncExternalStore } from 'react';

export type Layout = 'phone' | 'tablet' | 'desktop';

// snapshot이 읽는 차례: 데스크톱(1280) · 태블릿(768) · xl(1440). 차례를 바꾸면 useLayout의 해석도 함께 바꾼다.
const QUERIES = ['(min-width: 1280px)', '(min-width: 768px)', '(min-width: 1440px)'];

function subscribe(cb: () => void) {
  const mqs = QUERIES.map((q) => window.matchMedia(q));
  mqs.forEach((m) => m.addEventListener('change', cb));
  return () => mqs.forEach((m) => m.removeEventListener('change', cb));
}

/** 지금 배치를 문자열 하나로 만든다. 'desktop-xl'만 따로 두어 데스크톱과 xl을 가른다 */
function snapshot(): string {
  const [lg, md, xl] = QUERIES.map((q) => window.matchMedia(q).matches);
  return lg ? (xl ? 'desktop-xl' : 'desktop') : md ? 'tablet' : 'phone';
}

/** 배치와 xl 여부. 브라우저에서는 첫 그리기부터 창 크기를 읽고, 서버에서 그릴 때만 데스크톱 xl로 가정한다 */
export function useLayout(): { layout: Layout; xl: boolean } {
  const s = useSyncExternalStore(subscribe, snapshot, () => 'desktop-xl');
  return { layout: s.startsWith('desktop') ? 'desktop' : (s as Layout), xl: s === 'desktop-xl' };
}
