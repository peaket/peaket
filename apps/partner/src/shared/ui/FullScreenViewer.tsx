'use client';
// 화면 전체를 어둡게 덮고 내용을 크게 보는 겹(범용). 이미지는 ImageViewer가, 좌석맵처럼 직접 그리는 내용은 이 부품을 바로 쓴다.
//
// 쓰는 법: 열 때만 그린다. 여닫는 상태는 부모가 들고 있다.
//   {isOpen ? <FullScreenViewer title="좌석맵 크게 보기" onClose={() => setIsOpen(false)}>…</FullScreenViewer> : null}
//
// props
//   title      위 막대의 제목이자 대화상자의 이름
//   onClose    [닫기]·Esc·바깥 누르기. 부모가 상태를 꺼야 닫힌다
//   actions    위 막대 오른쪽, [닫기] 앞에 놓을 단추(확대·축소·이전·다음 등)
//   onKeyDown  겹 안에서 누른 키(좌우 화살표 등). Esc와 Tab은 이 부품이 맡는다
//   children   막대 아래 남은 자리를 채울 내용. 높이가 정해진 flex 세로 칸이라 flex: 1과 minHeight: 0을 주면 남은 자리를 다 채운다
//
// 바깥 누르기: 막대 아래에서 내용이 덮지 않은 자리(둘레 여백 포함)를 누르면 닫힌다. 내용 안의 빈자리도 바깥으로 치려면
// 그 요소에 {...VIEWER_BACKDROP}을 펼쳐 넣는다. 내용에서 누르기 시작해 바깥에서 뗀 것(지도 끌기)은 닫지 않는다.
// 열린 동안 바탕 스크롤을 막고 초점을 가두며, 닫히면 연 요소로 초점을 돌려준다.
import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { ModalLayer } from '@peaket/ds/modal-layer';
import { useFocusTrap } from '@peaket/ds/PartnerShell';
import { lockScroll } from '@peaket/ds/scroll-lock';

/** 이 속성이 있는 요소를 바로 누르면 바깥을 누른 것으로 친다 */
export const VIEWER_BACKDROP = { 'data-viewer-backdrop': '' } as const;

export interface FullScreenViewerProps {
  title: string;
  onClose: () => void;
  actions?: ReactNode;
  onKeyDown?: (e: KeyboardEvent<HTMLDivElement>) => void;
  children: ReactNode;
}

export function FullScreenViewer({ title, onClose, actions, onKeyDown, children }: FullScreenViewerProps) {
  const ref = useRef<HTMLDivElement>(null);
  const pressStartedAt = useRef<EventTarget | null>(null);
  const titleId = useId();
  useFocusTrap(ref, true, onClose);
  useEffect(() => lockScroll(), []);

  return (
    <ModalLayer>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="scrim"
        style={{ position: 'fixed', zIndex: 200, flexDirection: 'column', alignItems: 'stretch', justifyContent: 'flex-start', padding: 0 }}
        onKeyDown={onKeyDown}
      >
        <div className="row wrap" style={{ flex: 'none', gap: 8, padding: '10px 16px', background: 'var(--surface)', borderBottom: '1px solid var(--border)' }}>
          <h2 className="t-md fw-b grow ellipsis" id={titleId} style={{ minWidth: 0 }}>
            {title}
          </h2>
          {actions}
          <button className="btn btn-outline btn-sm" type="button" data-autofocus="" onClick={onClose}>
            <i className="ic ic-close" aria-hidden="true" />
            닫기
          </button>
        </div>
        {/* 바깥 누르기는 마우스 전용이다. 키보드로는 [닫기]와 Esc로 닫는다 */}
        <div
          {...VIEWER_BACKDROP}
          style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', padding: 16 }}
          onPointerDown={(e) => {
            pressStartedAt.current = e.target;
          }}
          onClick={(e) => {
            const target = e.target as Element;
            const isDragFromElsewhere = pressStartedAt.current !== null && pressStartedAt.current !== target;
            pressStartedAt.current = null;
            if (!isDragFromElsewhere && target.getAttribute('data-viewer-backdrop') !== null) onClose();
          }}
        >
          {children}
        </div>
      </div>
    </ModalLayer>
  );
}
