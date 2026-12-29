// 그림을 화면 가득 크게 본다. 휠·두 손가락·단추·+/- 글쇠로 확대하고, 화면을 넘치면 끌거나 화살표 글쇠로 옮긴다.
// 두 번 누르면 확대와 전체 보기를 오간다. Esc와 [닫기]로 닫는다(초점 가두기와 되돌리기는 Overlay가 한다).
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { lockScroll } from '@peaket/ds/scroll-lock';
import { Overlay } from '@/shared/ui/Overlay';
import { canMove, clampView, FITTED, fittedSize, MAX_SCALE, MIN_SCALE, moveBy, STEP, zoomAt, type Point, type Size, type View } from './zoom';
import './image-viewer.css';

const KEY_MOVE_PX = 80;
const DOUBLE_CLICK_ZOOM = 2.5;
const NO_SIZE: Size = { width: 0, height: 0 };
const CENTER: Point = { x: 0, y: 0 };

export interface ImageViewerProps {
  src: string;
  alt: string;
  title: string;
  onClose(): void;
}

export function ImageViewer({ src, alt, title, onClose }: ImageViewerProps) {
  const stage = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<Size>(NO_SIZE);
  const [natural, setNatural] = useState<Size>(NO_SIZE);
  const [view, setView] = useState<View>(FITTED);
  const [isDragging, setDragging] = useState(false);
  const [hasFailed, setFailed] = useState(false);
  const pointers = useRef(new Map<number, Point>());
  const fitted = fittedSize(natural, box);

  useEffect(() => lockScroll(), []);

  useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return undefined;
    const measure = () => setBox({ width: el.clientWidth, height: el.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const zoom = useCallback((factor: number, at: Point = CENTER) => setView((v) => zoomAt(v, factor, at, fittedSize(natural, box), box)), [natural, box]);

  /** 창 좌표를 칸 한가운데 기준으로 바꾼다 */
  const fromCenter = useCallback((p: { clientX: number; clientY: number }): Point => {
    const r = stage.current?.getBoundingClientRect();
    return r ? { x: p.clientX - r.left - r.width / 2, y: p.clientY - r.top - r.height / 2 } : CENTER;
  }, []);

  // React의 onWheel은 기본 동작을 막을 수 없어(수동 듣기) 직접 단다
  useEffect(() => {
    const el = stage.current;
    if (!el) return undefined;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      zoom(Math.exp(-Math.max(-100, Math.min(100, e.deltaY)) * 0.003), fromCenter(e));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoom, fromCenter]);

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, fromCenter(e));
    setDragging(true);
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const before = pointers.current.get(e.pointerId);
    if (!before) return;
    const now = fromCenter(e);
    const other = [...pointers.current].find(([id]) => id !== e.pointerId)?.[1];
    pointers.current.set(e.pointerId, now);
    if (!other) {
      setView((v) => moveBy(v, { x: now.x - before.x, y: now.y - before.y }, fitted, box));
      return;
    }
    // 두 손가락: 벌어진 비율만큼, 두 손가락 가운데를 기준으로 확대한다
    const gap = (p: Point) => Math.max(1, Math.hypot(p.x - other.x, p.y - other.y));
    zoom(gap(now) / gap(before), { x: (now.x + other.x) / 2, y: (now.y + other.y) / 2 });
  };
  const onPointerEnd = (e: PointerEvent<HTMLDivElement>) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size === 0) setDragging(false);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const move: Record<string, Point> = {
      ArrowLeft: { x: KEY_MOVE_PX, y: 0 },
      ArrowRight: { x: -KEY_MOVE_PX, y: 0 },
      ArrowUp: { x: 0, y: KEY_MOVE_PX },
      ArrowDown: { x: 0, y: -KEY_MOVE_PX },
    };
    const by = move[e.key];
    if (by) setView((v) => moveBy(v, by, fitted, box));
    else if (e.key === '+' || e.key === '=') zoom(STEP);
    else if (e.key === '-') zoom(1 / STEP);
    else if (e.key === '0') setView(FITTED);
    else return;
    e.preventDefault();
  };

  const shown = clampView(view, fitted, box);
  const isMovable = canMove(shown, fitted, box);
  return (
    <Overlay onClose={onClose}>
      <div className="image-viewer" role="dialog" aria-modal="true" aria-label={`${title} 크게 보기`} onKeyDown={onKeyDown}>
        <div className="image-viewer-bar">
          <strong className="t-sm grow">{title}</strong>
          <button className="btn btn-outline btn-sm" type="button" aria-label="축소" disabled={shown.scale <= MIN_SCALE} onClick={() => zoom(1 / STEP)}>
            <i className="ic ic-zoom-out" aria-hidden="true" />
          </button>
          <span className="t-sm num image-viewer-scale" role="status" aria-label={`배율 ${Math.round(shown.scale * 100)}%`}>
            {Math.round(shown.scale * 100)}%
          </span>
          <button className="btn btn-outline btn-sm" type="button" aria-label="확대" disabled={shown.scale >= MAX_SCALE} onClick={() => zoom(STEP)}>
            <i className="ic ic-zoom-in" aria-hidden="true" />
          </button>
          <button className="btn btn-outline btn-sm" type="button" onClick={() => setView(FITTED)}>
            전체 보기
          </button>
          <button className="btn btn-outline btn-sm" type="button" onClick={onClose}>
            닫기
          </button>
        </div>
        <div
          ref={stage}
          // 그림을 눌러도 초점이 창 안에 남아 글쇠가 이어진다
          tabIndex={0}
          role="group"
          aria-label="확대한 그림"
          className={`image-viewer-stage${isMovable ? ' is-movable' : ''}${isDragging ? ' is-dragging' : ''}`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerEnd}
          onPointerCancel={onPointerEnd}
          onDoubleClick={(e) => (shown.scale > MIN_SCALE ? setView(FITTED) : zoom(DOUBLE_CLICK_ZOOM, fromCenter(e)))}
        >
          {hasFailed ? (
            <p className="t-sm" role="alert">
              그림을 불러오지 못했습니다.
            </p>
          ) : (
            <img
              src={src}
              alt={alt}
              draggable={false}
              onLoad={(e) => setNatural({ width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight })}
              onError={() => setFailed(true)}
              style={{ width: fitted.width || undefined, height: fitted.height || undefined, transform: `translate(${shown.x}px, ${shown.y}px) scale(${shown.scale})` }}
            />
          )}
        </div>
        <p className="t-xs image-viewer-help">휠이나 두 번 누르기로 확대하고, 확대한 그림은 끌어서 옮깁니다. 글쇠는 + - 0과 화살표입니다.</p>
      </div>
    </Overlay>
  );
}
