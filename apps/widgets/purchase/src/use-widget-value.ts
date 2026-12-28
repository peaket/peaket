// 원격 위젯의 값: 처음에 위젯 조회(REST)로 채우고 위젯 흐름(SSE)의 값으로 바꾼다. 통로는 호스트가 넘긴 ConsoleServices뿐이다.
// 조회가 실패해도 흐름이 값을 주면 오류를 거둔다. 둘 다 없으면 isFailed라 화면이 [다시 시도]를 보인다.
import { useCallback, useEffect, useState } from 'react';
import type { WidgetKey, WidgetProps } from '@peaket/console-contract';

export interface WidgetRead<T> {
  value: T | null;
  isFailed: boolean;
  reload(): void;
  /** 1초마다 가는 시계(신선도 글) */
  nowMs: number;
}

export function useWidgetValue<T extends { at: string }>(key: string, { eventId, services, onStatus }: Pick<WidgetProps, 'eventId' | 'services' | 'onStatus'>): WidgetRead<T> {
  const [value, setValue] = useState<T | null>(null);
  const [isFailed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    let isCurrent = true;
    const show = (v: T) => {
      if (!isCurrent) return;
      setFailed(false);
      setValue(v);
    };
    setFailed(false);
    services.data.query<T>(key as WidgetKey, { eventId }).then(show, (e: unknown) => {
      services.telemetry.error(e);
      if (isCurrent) setFailed(true);
    });
    const stop = services.data.subscribe<T>(key as WidgetKey, { eventId }, show);
    return () => {
      isCurrent = false;
      stop();
    };
  }, [key, eventId, services, attempt]);

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const at = value?.at;
  useEffect(() => {
    if (at) onStatus({ freshnessMs: Math.max(0, nowMs - Date.parse(at)), source: 'prometheus' });
  }, [at, nowMs, onStatus]);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  return { value, isFailed: isFailed && value === null, reload, nowMs };
}
