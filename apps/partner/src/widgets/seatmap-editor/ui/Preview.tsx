'use client';
// 미리보기(d5 §6.5 '미리보기', FE-T38 ④): 팬에게 보일 좌석맵을 화면 안에 그리고, [크게 보기]로 화면 전체에 띄운다.
import { type RefObject, useRef, useState } from 'react';
import { useStore } from 'zustand';
import { FullScreenViewer } from '@/shared/ui/FullScreenViewer';
import type { EditorStore } from '../model/store';
import { PreviewCanvas, type PreviewHandle, type PreviewLevel } from './PreviewCanvas';

const LEVEL_TEXT: Record<PreviewLevel, string> = {
  overview: '전체 배치',
  zoomed: '확대한 배치',
  seats: '확대한 좌석',
  empty: '좌석이 없어 미리보기를 그릴 수 없습니다. 좌석을 채운 뒤 보세요.',
  error: '미리보기를 그리지 못했습니다',
};
const ZOOM_FACTOR = 1.5;

function ZoomButtons({ view, isDisabled }: { view: RefObject<PreviewHandle | null>; isDisabled: boolean }) {
  return (
    <div className="row" role="group" aria-label="미리보기 배율" style={{ gap: 4 }}>
      <button className="icon-btn icon-btn-sm" type="button" aria-label="축소" disabled={isDisabled} onClick={() => view.current?.zoomBy(1 / ZOOM_FACTOR)}>
        <i className="ic ic-zoom-out" aria-hidden="true" />
      </button>
      <button className="icon-btn icon-btn-sm" type="button" aria-label="확대" disabled={isDisabled} onClick={() => view.current?.zoomBy(ZOOM_FACTOR)}>
        <i className="ic ic-zoom-in" aria-hidden="true" />
      </button>
      <button className="btn btn-text btn-sm" type="button" disabled={isDisabled} onClick={() => view.current?.fit()}>
        화면에 맞추기
      </button>
    </div>
  );
}

export function Preview({ store }: { store: EditorStore }) {
  const doc = useStore(store, (s) => s.doc);
  const version = useStore(store, (s) => s.version);
  const view = useRef<PreviewHandle>(null);
  const [level, setLevel] = useState<PreviewLevel>('overview');
  const [isLarge, setIsLarge] = useState(false);
  const isBlank = level === 'empty' || level === 'error';
  return (
    <div className="col" style={{ gap: 8 }}>
      <div className="row wrap" style={{ gap: 6 }}>
        <span className="t-sm" role="status">
          {LEVEL_TEXT[level]}
        </span>
        <span className="grow" />
        <ZoomButtons view={view} isDisabled={isBlank} />
        <button className="btn btn-outline btn-sm" type="button" disabled={isBlank} onClick={() => setIsLarge(true)}>
          <i className="ic ic-external" aria-hidden="true" />
          크게 보기
        </button>
      </div>
      {/* 휴대폰에서는 위아래로 쓸면 페이지가 움직여야 한다 */}
      <PreviewCanvas ref={view} doc={doc} version={version} onLevel={setLevel} style={{ height: 520, touchAction: 'pan-y' }} />
      {isLarge ? <LargePreview store={store} onClose={() => setIsLarge(false)} /> : null}
    </div>
  );
}

function LargePreview({ store, onClose }: { store: EditorStore; onClose: () => void }) {
  const doc = useStore(store, (s) => s.doc);
  const version = useStore(store, (s) => s.version);
  const view = useRef<PreviewHandle>(null);
  const [level, setLevel] = useState<PreviewLevel>('overview');
  return (
    <FullScreenViewer
      title="좌석맵 크게 보기"
      onClose={onClose}
      actions={
        <>
          <span className="t-sm muted max-md:hidden" role="status">
            {LEVEL_TEXT[level]}
          </span>
          <ZoomButtons view={view} isDisabled={false} />
        </>
      }
    >
      <PreviewCanvas ref={view} doc={doc} version={version} onLevel={setLevel} style={{ flex: 1, minHeight: 0, background: 'var(--surface)', touchAction: 'none' }} />
    </FullScreenViewer>
  );
}
