'use client';
// 올린 그림 크게 보기(FullScreenViewer의 이미지용). 여러 장이면 [이전]·[다음]과 좌우 화살표로 넘긴다.
// 처음에는 화면에 맞춰 보이고, 세로로 긴 상세 이미지만 원래 크기로 열어 세로로 스크롤해 읽는다. 사람이 고른 크기는 그 그림을 보는 동안만 남는다.
//   {openIndex !== null ? <ImageViewer images={images} startIndex={openIndex} onClose={() => setOpenIndex(null)} /> : null}
import { useRef, useState, type KeyboardEvent } from 'react';
import { FullScreenViewer, VIEWER_BACKDROP } from './FullScreenViewer';

export interface ViewerImage {
  src: string;
  /** 위 막대에 보일 이름 */
  name: string;
  alt: string;
}

export interface ImageViewerProps {
  images: readonly ViewerImage[];
  startIndex: number;
  onClose: () => void;
}

/** 높이가 너비의 이 배수를 넘으면 화면에 맞췄을 때 글을 읽을 수 없다 */
const LONG_IMAGE_RATIO = 2;

type ImageSize = 'fit' | 'original';

export function ImageViewer({ images, startIndex, onClose }: ImageViewerProps) {
  const [index, setIndex] = useState(startIndex);
  const [size, setSize] = useState<ImageSize>('fit');
  const scrollArea = useRef<HTMLDivElement>(null);
  const image = images[index];
  if (!image) return null;

  const isMultiple = images.length > 1;
  const isFit = size === 'fit';

  function show(next: number) {
    if (next < 0 || next >= images.length) return;
    setIndex(next);
    setSize('fit');
    scrollArea.current?.scrollTo?.({ top: 0, left: 0 });
  }

  function onKeyDown(e: KeyboardEvent) {
    const area = scrollArea.current;
    // 옆으로 넘치는 그림에서는 좌우 화살표를 스크롤에 양보한다
    if (area && area.scrollWidth > area.clientWidth) return;
    if (e.key === 'ArrowLeft') show(index - 1);
    if (e.key === 'ArrowRight') show(index + 1);
  }

  return (
    <FullScreenViewer
      title={image.name}
      onClose={onClose}
      onKeyDown={onKeyDown}
      actions={
        <>
          {isMultiple ? (
            <div className="row" style={{ gap: 8 }} role="group" aria-label="이미지 넘기기">
              {/* 끝에서 disabled로 잠그면 초점을 잃어 aria-disabled로 알린다 */}
              <button className="btn btn-outline btn-sm" type="button" aria-disabled={index === 0} onClick={() => show(index - 1)}>
                <i className="ic ic-chevron-left" aria-hidden="true" />
                이전
              </button>
              <span className="t-sm num" role="status">
                {index + 1} / {images.length}
              </span>
              <button className="btn btn-outline btn-sm" type="button" aria-disabled={index === images.length - 1} onClick={() => show(index + 1)}>
                다음
                <i className="ic ic-chevron-right" aria-hidden="true" />
              </button>
            </div>
          ) : null}
          <button className="btn btn-outline btn-sm" type="button" onClick={() => setSize(isFit ? 'original' : 'fit')}>
            <i className={isFit ? 'ic ic-zoom-in' : 'ic ic-zoom-out'} aria-hidden="true" />
            {isFit ? '원래 크기' : '화면 맞춤'}
          </button>
        </>
      }
    >
      {/* 넘치는 그림을 키보드로 스크롤하려면 초점을 받아야 해서 tabIndex를 둔다 */}
      <div {...VIEWER_BACKDROP} ref={scrollArea} role="region" aria-label="확대한 이미지" tabIndex={0} style={{ flex: 1, minHeight: 0, display: 'flex', overflow: 'auto', overscrollBehavior: 'contain' }}>
        <img
          key={image.src}
          src={image.src}
          alt={image.alt || image.name}
          onLoad={(e) => {
            const { naturalWidth, naturalHeight } = e.currentTarget;
            if (naturalHeight > naturalWidth * LONG_IMAGE_RATIO) setSize('original');
          }}
          // margin auto는 작은 그림을 가운데 두면서, 넘칠 때 위·왼쪽이 잘리지 않게 한다
          style={{ margin: 'auto', flex: 'none', ...(isFit ? { maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' } : { maxWidth: 'none' }) }}
        />
      </div>
    </FullScreenViewer>
  );
}
