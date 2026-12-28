// SCR-070 캡처 미리보기. 위를 끌어 가릴 자리를 만들고, 만든 상자를 그림 위에 그대로 보인다.
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { maskRegionOfDrag, type MaskRegion } from '../model/investigations';

export interface CapturePreviewProps {
  bitmap: ImageBitmap;
  regions: readonly MaskRegion[];
  onRegion: (region: MaskRegion) => void;
}

interface Point {
  x: number;
  y: number;
}

/** 가릴 자리는 그림 크기에 대한 비율이라, 그림이 줄어 보여도 백분율로 놓으면 같은 자리다 */
const placeOf = (r: MaskRegion): CSSProperties => ({ left: `${r.x * 100}%`, top: `${r.y * 100}%`, width: `${r.w * 100}%`, height: `${r.h * 100}%` });

export function CapturePreview({ bitmap, regions, onRegion }: CapturePreviewProps) {
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const [drag, setDrag] = useState<{ start: Point; current: Point; size: { width: number; height: number } } | null>(null);

  // canvas 크기는 비트맵 크기(width·height 속성)라, 표시 크기로 만든 가림 상자 비율이 원본 비율과 같다
  useEffect(() => {
    canvas.current?.getContext('2d')?.drawImage(bitmap, 0, 0);
  }, [bitmap]);

  const at = (e: PointerEvent<HTMLDivElement>) => {
    // 감싼 칸은 화면 폭만큼 늘어날 수 있어 그림의 자리로 잰다(칸으로 재면 서버가 다른 자리를 칠한다)
    const box = (canvas.current ?? e.currentTarget).getBoundingClientRect();
    return { size: { width: box.width, height: box.height }, point: { x: e.clientX - box.left, y: e.clientY - box.top } };
  };
  const dragged = drag ? maskRegionOfDrag(drag.start, drag.current, drag.size) : null;

  return (
    <div
      className="fraud-capture"
      onPointerDown={(e) => {
        const { point, size } = at(e);
        setDrag({ start: point, current: point, size });
        // 그림 밖에서 손을 떼도 끌기가 끝나게 이 칸이 포인터를 붙든다
        e.currentTarget.setPointerCapture?.(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (drag) setDrag({ ...drag, current: at(e).point });
      }}
      onPointerUp={(e) => {
        if (!drag) return;
        const { point, size } = at(e);
        const region = maskRegionOfDrag(drag.start, point, size);
        if (region) onRegion(region);
        setDrag(null);
      }}
      onPointerCancel={() => setDrag(null)}
    >
      <canvas ref={canvas} width={bitmap.width} height={bitmap.height} role="img" aria-label="캡처 미리보기" />
      {regions.map((r, i) => <span key={`${i}-${r.x}-${r.y}`} className="fraud-mask" aria-hidden="true" style={placeOf(r)}>{i + 1}</span>)}
      {dragged ? <span className="fraud-mask" aria-hidden="true" style={placeOf(dragged)} /> : null}
    </div>
  );
}
