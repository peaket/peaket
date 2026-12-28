// SCR-070 등록한 게시물의 보기용 사본(서버가 가린 그림). 콘솔 CSP의 img-src에 blob:이 없어 img가 아니라 canvas에 그린다.
import { useEffect, useRef } from 'react';

export function CaptureView({ bitmap }: { bitmap: ImageBitmap }) {
  const canvas = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    canvas.current?.getContext('2d')?.drawImage(bitmap, 0, 0);
  }, [bitmap]);
  return <canvas ref={canvas} width={bitmap.width} height={bitmap.height} role="img" aria-label="게시물 보기용 사본" className="fraud-capture-view" />;
}
