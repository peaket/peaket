// 카메라 영상에서 QR 글자를 읽는다. 디코딩은 판정 Worker가 하고, 여기서는 프레임을 떠 보내기만 한다(frontend §5.5).
import { useCallback, useEffect, useRef, useState } from 'react';
import { ScanWorkerClient } from '../workers/scan-worker-client';

const FRAME_INTERVAL_MS = 150;

export interface ScanWorker {
  client?: ScanWorkerClient;
  /** Worker를 띄우지 못했거나 QR 디코더가 없는 기기다. 다시 해도 되지 않는다 */
  broken: boolean;
  markBroken(): void;
}

/** 판정 Worker 하나. 화면을 떠나면 끝낸다 */
export function useScanWorker(): ScanWorker {
  const [client, setClient] = useState<ScanWorkerClient>();
  const [broken, setBroken] = useState(false);
  useEffect(() => {
    let created: ScanWorkerClient | undefined;
    try {
      created = new ScanWorkerClient({ worker: new Worker(new URL('../workers/scan.worker.ts', import.meta.url), { type: 'module' }) });
      setClient(created);
    } catch {
      setBroken(true);
    }
    return () => created?.dispose();
  }, []);
  const markBroken = useCallback(() => setBroken(true), []);
  return { ...(client ? { client } : {}), broken, markBroken };
}

/** reading인 동안 150ms마다 한 프레임을 읽고, 읽은 글자를 onRead에 준다. 같은 글자도 읽을 때마다 준다 */
export function useQrReader(o: { video: HTMLVideoElement | null; worker: ScanWorker; reading: boolean; onRead(raw: string): void }): void {
  const { video, reading } = o;
  const { client, markBroken } = o.worker;
  const onRead = useRef(o.onRead);
  useEffect(() => {
    onRead.current = o.onRead;
  });

  useEffect(() => {
    if (!reading || !client || !video) return;
    let active = true;
    let busy = false;
    const readFrame = async () => {
      if (busy) return;
      busy = true;
      try {
        const frame = captureFrame(video);
        if (!frame) return;
        const decoded = await client.decodeDetailed(frame);
        if (!active) return;
        if (decoded.reason === 'NO_DECODER') markBroken();
        else if (decoded.raw) onRead.current(decoded.raw);
      } finally {
        busy = false;
      }
    };
    const timer = setInterval(() => void readFrame(), FRAME_INTERVAL_MS);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [reading, client, video, markBroken]);
}

/** 지금 프레임의 픽셀. 뜨지 못하면 이번 프레임을 건너뛴다 */
function captureFrame(video: HTMLVideoElement): ImageData | undefined {
  const width = video.videoWidth || 640;
  const height = video.videoHeight || 480;
  try {
    const ctx = new OffscreenCanvas(width, height).getContext('2d');
    ctx?.drawImage(video, 0, 0, width, height);
    return ctx?.getImageData(0, 0, width, height);
  } catch {
    return undefined;
  }
}
