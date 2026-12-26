// SCR-070 캡처 미리보기. 위를 끌어 가릴 자리를 만든다.
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { maskRegionOfDrag, type MaskRegion } from '../model/investigations';

export interface CapturePreviewProps {
  bitmap: ImageBitmap;
  onRegion: (region: MaskRegion) => void;
}

interface Point {
  x: number;
  y: number;
}

export function CapturePreview({ bitmap, onRegion }: CapturePreviewProps) {
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const [drag, setDrag] = useState<{ start: Point; current: Point } | null>(null);

  // canvas 크기는 비트맵 크기(width·height 속성)라, 표시 크기로 만든 가림 상자 비율이 원본 비율과 같다
  useEffect(() => {
    canvas.current?.getContext('2d')?.drawImage(bitmap, 0, 0);
  }, [bitmap]);

  const at = (e: PointerEvent<HTMLDivElement>) => {
    // 감싼 칸은 화면 폭만큼 늘어날 수 있어 그림의 자리로 잰다(칸으로 재면 서버가 다른 자리를 칠한다)
    const box = (canvas.current ?? e.currentTarget).getBoundingClientRect();
    return { box, point: { x: e.clientX - box.left, y: e.clientY - box.top } };
  };

  return (
    <div
      className="capture-preview"
      style={{ position: 'relative', display: 'inline-block' }}
      onPointerDown={(e) => {
        const { point } = at(e);
        setDrag({ start: point, current: point });
      }}
      onPointerMove={(e) => {
        if (drag) setDrag({ start: drag.start, current: at(e).point });
      }}
      onPointerUp={(e) => {
        if (!drag) return;
        const { box, point } = at(e);
        const region = maskRegionOfDrag(drag.start, point, { width: box.width, height: box.height });
        if (region) onRegion(region);
        setDrag(null);
      }}
    >
      <canvas ref={canvas} width={bitmap.width} height={bitmap.height} role="img" aria-label="캡처 미리보기" style={{ maxWidth: 480 }} />
      {drag ? (
        <span
          style={{
            position: 'absolute',
            left: Math.min(drag.start.x, drag.current.x),
            top: Math.min(drag.start.y, drag.current.y),
            width: Math.abs(drag.current.x - drag.start.x),
            height: Math.abs(drag.current.y - drag.start.y),
            border: '2px solid #d33',
            pointerEvents: 'none',
          }}
        />
      ) : null}
    </div>
  );
}
