// 호스트가 그리는 위젯의 값: 처음에 위젯 조회(GET /v1/ops/widgets/{key})로 채우고, 보이는 동안 위젯 흐름의 값으로 바꾼다(원격 위젯과 같은 통로).
// 조회가 그래프의 지난 값을 함께 주는 위젯은 선도 돌려준다. 그 뒤의 점은 흐름의 값으로 잇는다.
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { WidgetKey } from '@peaket/console-contract';
import { slotFor } from '@/shared/api/live';
import { liveValueStateOf, type DashboardWidgetKey, type LiveValueState } from '../../model/live-widgets';
import { WIDGET_CHARTS } from '../../model/widget-charts';
import { LINE_GAP_MS, WidgetLines, type LinePoints, type WidgetHistory } from '../../model/widget-lines';

export interface WidgetResult<T> {
  value: T | undefined;
  state: LiveValueState;
  /** 그래프로 그릴 선. 지난 값을 주지 않는 위젯이면 null */
  lines: LinePoints | null;
  /** 그 칸만 다시 읽는다(흐름 구독은 그대로) */
  reload(): void;
}

type Drawable = { at?: string; history?: WidgetHistory };

export function useWidgetResult<T>(key: DashboardWidgetKey, eventId: string | null): WidgetResult<T> {
  const slot = useMemo(() => slotFor(`live-${key}`), [key]);
  const [value, setValue] = useState<T | undefined>(undefined);
  const [lines, setLines] = useState<LinePoints | null>(null);
  const [hasFailed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => () => slot.dispose(), [slot]);
  useEffect(() => {
    const { data } = slot.services;
    let isCurrent = true;
    let drawn: WidgetLines | null = null;
    let lastReadMs = 0;

    const read = () => {
      lastReadMs = Date.now();
      return data.query<T>(key as string as WidgetKey, { eventId });
    };
    const draw = (v: T) => {
      const { history } = v as Drawable;
      if (history) drawn = new WidgetLines(history);
      else drawn?.push(v as Drawable);
      setLines(drawn?.points() ?? null);
    };
    // 탭을 숨겼거나 연결이 끊겨 사이가 비었거나, 처음 조회가 지난 값을 주지 못한 위젯
    const lacksHistory = (v: Drawable) => (drawn ? drawn.isBehind(v) : key in WIDGET_CHARTS);
    const refill = () => {
      if (Date.now() - lastReadMs < LINE_GAP_MS) return;
      read().then(
        (v) => isCurrent && draw(v),
        () => undefined,
      );
    };

    setValue(undefined);
    setLines(null);
    setFailed(false);
    read().then(
      (v) => {
        if (!isCurrent) return;
        // 흐름의 값이 먼저 왔으면 그쪽이 새것이다
        setValue((streamed) => streamed ?? v);
        draw(v);
      },
      () => isCurrent && setFailed(true),
    );
    const stop = data.subscribe<T>(key as string as WidgetKey, {}, (v) => {
      if (!isCurrent) return;
      setValue(v);
      if (lacksHistory(v as Drawable)) refill();
      else draw(v);
    });
    return () => {
      isCurrent = false;
      stop();
    };
  }, [slot, key, eventId, attempt]);
  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  return { value, state: liveValueStateOf(value as { error?: string } | undefined, hasFailed), lines, reload };
}
