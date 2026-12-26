// 실제 연결 화면의 구독 훅. 값을 만드는 일은 live-runtime·device-loop이 하고 여기서는 읽기만 한다.
import { useEffect, useReducer, useState, useSyncExternalStore } from 'react';
import { deviceLoop } from './device-loop';
import { liveRuntime } from './live-runtime';
import type { LiveView } from './live-view';

export function useLiveView(): LiveView {
  return useSyncExternalStore(liveRuntime.subscribe, liveRuntime.snapshot, liveRuntime.snapshot);
}

/** 이 기기에 남은 올리지 못한 기록 수. 화면이 뜰 때 바로 한 번 올려 본다 */
export function usePendingRecords(): number {
  useEffect(() => void deviceLoop.tick(), []);
  return useSyncExternalStore(deviceLoop.subscribe, deviceLoop.snapshot, deviceLoop.snapshot);
}

function subscribeOnline(onChange: () => void): () => void {
  window.addEventListener('online', onChange);
  window.addEventListener('offline', onChange);
  return () => {
    window.removeEventListener('online', onChange);
    window.removeEventListener('offline', onChange);
  };
}

/** 브라우저가 아는 연결 상태 */
export function useOnline(): boolean {
  return useSyncExternalStore(subscribeOnline, () => navigator.onLine);
}

/** '3분 전'·'N초 뒤'처럼 시간이 지나면 바뀌는 글을 위한 지금 시각(기기 시각 ms) */
export function useNow(everyMs = 1_000): number {
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const timer = setInterval(tick, everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  // 다른 까닭으로 다시 그릴 때도 지금 시각이라야 '5분 뒤'가 5:01로 보이지 않는다
  return Date.now();
}

/** 새 앱 판이 받아져 기다리고 있는가. 첫 설치는 앞 판이 없어 세지 않는다 */
export function useWaitingUpdate(): boolean {
  const [waiting, setWaiting] = useState(false);
  useEffect(() => {
    const container = navigator.serviceWorker;
    if (!container) return;
    let active = true;
    const look = (registration: ServiceWorkerRegistration) => {
      if (active) setWaiting(Boolean(registration.waiting && container.controller));
    };
    void container
      .getRegistration()
      .then((registration) => {
        if (!registration) return;
        look(registration);
        registration.addEventListener('updatefound', () => {
          registration.installing?.addEventListener('statechange', () => look(registration));
        });
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);
  return waiting;
}
