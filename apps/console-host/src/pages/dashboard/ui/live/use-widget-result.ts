// 호스트가 그리는 위젯의 값: 처음에 위젯 조회(GET /v1/ops/widgets/{key})로 채우고, 보이는 동안 위젯 흐름의 값으로 바꾼다(원격 위젯과 같은 통로).
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { WidgetKey } from '@peaket/console-contract';
import { slotFor } from '@/shared/api/live';
import { liveValueStateOf, type DashboardWidgetKey, type LiveValueState } from '../../model/live-widgets';

export interface WidgetResult<T> {
  value: T | undefined;
  state: LiveValueState;
  /** 그 칸만 다시 읽는다(흐름 구독은 그대로) */
  reload(): void;
}

export function useWidgetResult<T>(key: DashboardWidgetKey, eventId: string | null): WidgetResult<T> {
  const slot = useMemo(() => slotFor(`live-${key}`), [key]);
  const [value, setValue] = useState<T | undefined>(undefined);
  const [hasFailed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => () => slot.dispose(), [slot]);
  useEffect(() => {
    const { data } = slot.services;
    let isCurrent = true;
    setValue(undefined);
    setFailed(false);
    data.query<T>(key as string as WidgetKey, { eventId }).then(
      // 흐름의 값이 먼저 왔으면 그쪽이 새것이다
      (v) => isCurrent && setValue((streamed) => streamed ?? v),
      () => isCurrent && setFailed(true),
    );
    const stop = data.subscribe<T>(key as string as WidgetKey, {}, (v) => isCurrent && setValue(v));
    return () => {
      isCurrent = false;
      stop();
    };
  }, [slot, key, eventId, attempt]);
  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  return { value, state: liveValueStateOf(value as { error?: string } | undefined, hasFailed), reload };
}
