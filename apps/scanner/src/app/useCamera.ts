// 후면 카메라 하나를 켜고 끈다. 판정마다 다시 켜지 않도록 프레임을 읽는 일(useQrReader)과 나눈다.
import { useCallback, useEffect, useState, type RefCallback } from 'react';
import { cameraFailureOf, type CameraFailure } from './camera';

/** 권한이 이미 있으면 곧바로 켜진다. 그 짧은 사이에 권한 안내가 번쩍이지 않게 이만큼 기다렸다가 보인다 */
const PERMISSION_NOTICE_DELAY_MS = 400;

/** starting은 켜는 중, waiting은 사람이 권한 요청에 답하기를 기다리는 때다 */
export type CameraStatus = 'starting' | 'waiting' | 'live' | CameraFailure;

export interface Camera {
  status: CameraStatus;
  /** 영상을 보일 video 요소에 단다 */
  videoRef: RefCallback<HTMLVideoElement>;
  video: HTMLVideoElement | null;
  /** 거부·고장 뒤 다시 켠다 */
  retry(): void;
}

export function useCamera(enabled: boolean): Camera {
  const [status, setStatus] = useState<CameraStatus>('starting');
  const [stream, setStream] = useState<MediaStream>();
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    let opened: MediaStream | undefined;
    setStatus('starting');
    const notice = setTimeout(() => active && setStatus('waiting'), PERMISSION_NOTICE_DELAY_MS);
    const stop = (s: MediaStream) => s.getTracks().forEach((track) => track.stop());
    const settle = (next: CameraStatus) => {
      clearTimeout(notice);
      if (active) setStatus(next);
    };
    void (async () => {
      try {
        const media = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } } });
        if (!active) return stop(media);
        opened = media;
        // 쓰던 중에 카메라가 끊기면(케이블·다른 앱) 고장으로 본다. 앱이 끈 것은 이 사건을 내지 않는다
        for (const track of media.getTracks()) track.addEventListener('ended', () => settle('broken'));
        setStream(media);
        settle('live');
      } catch (error) {
        settle(cameraFailureOf(error));
      }
    })();
    return () => {
      active = false;
      clearTimeout(notice);
      if (opened) stop(opened);
      setStream(undefined);
    };
  }, [enabled, attempt]);

  useEffect(() => {
    if (!video || !stream) return;
    video.srcObject = stream;
    void video.play().catch(() => undefined);
    return () => {
      video.srcObject = null;
    };
  }, [video, stream]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { status, videoRef: setVideo, video, retry };
}
