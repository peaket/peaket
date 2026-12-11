'use client';
// 공연 마법사 하단 실행 막대. 그려진 높이를 문서 스크롤 여백으로 넘겨 Tab으로 옮긴 초점이 막대에 가리지 않게 한다
// (docs/frontend.md §5.11 '초점이 가려지지 않게', WCAG 2.4.11). 마법사 틀은 서버 부품이라 훅을 쓸 수 없어 이 조각만 클라이언트로 나눴다.
// 이 막대는 파트너 /events/new·/events/[id]/edit·/events/[id]/sale-review와 실제 위저드가 함께 쓴다.
import type { CSSProperties, ReactNode } from 'react';
import { useStickyInset } from '@peaket/ds/sticky-inset';

export function ActionBarBase({ className, style, children }: { className: string; style?: CSSProperties; children: ReactNode }) {
  const inset = useStickyInset('bottom');
  return (
    <div className={className} style={style} ref={inset}>
      {children}
    </div>
  );
}
