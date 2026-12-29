// 인시던트 리플레이의 사건 목록. 누르면 그 시각으로 옮긴다. 탭으로는 지금 사건 하나에만 들어오고, 안에서는 화살표·Home·End로 옮긴다.
import { useEffect, useRef, type KeyboardEvent } from 'react';
import { kstExact } from '@/shared/lib/kst';
import type { ReplayEvent } from '../../model/replay';

const STEP: Record<string, (index: number, last: number) => number> = {
  ArrowDown: (index, last) => Math.min(index + 1, last),
  ArrowUp: (index) => Math.max(index - 1, 0),
  Home: () => 0,
  End: (_, last) => last,
};

/** 지금 사건이 목록 밖으로 나가면 목록만 굴린다. scrollIntoView는 재생하는 동안 화면 전체를 움직인다 */
function keepInView(list: HTMLElement, item: HTMLElement) {
  const bottom = item.offsetTop + item.offsetHeight;
  if (item.offsetTop < list.scrollTop) list.scrollTop = item.offsetTop;
  else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
}

export interface ReplayEventListProps {
  events: readonly ReplayEvent[];
  /** 마지막으로 지나간 사건. 아직 없으면 -1 */
  currentIndex: number;
  onSeek(ms: number): void;
}

export function ReplayEventList({ events, currentIndex, onSeek }: ReplayEventListProps) {
  const listRef = useRef<HTMLOListElement>(null);
  const itemOf = (index: number) => listRef.current?.children[index] as HTMLElement | undefined;

  useEffect(() => {
    const list = listRef.current;
    const item = list?.children[currentIndex] as HTMLElement | undefined;
    if (list && item) keepInView(list, item);
  }, [currentIndex]);

  const moveBy = (e: KeyboardEvent, index: number) => {
    const next = STEP[e.key]?.(index, events.length - 1);
    if (next === undefined) return;
    e.preventDefault();
    onSeek(events[next]!.atMs);
    itemOf(next)?.querySelector('button')?.focus();
  };

  return (
    <ol className="audit-timeline" ref={listRef} aria-label="사건 목록. 고르면 그 시각으로 옮깁니다">
      {events.map((e, i) => (
        <li key={`${e.atMs}:${e.kind}:${i}`}>
          <button
            type="button"
            className={i <= currentIndex ? undefined : 'is-ahead'}
            aria-current={i === currentIndex ? 'true' : undefined}
            tabIndex={i === Math.max(currentIndex, 0) ? 0 : -1}
            onClick={() => onSeek(e.atMs)}
            onKeyDown={(event) => moveBy(event, i)}
          >
            <span className="muted cmd-nowrap">{kstExact(new Date(e.atMs).toISOString())}</span>
            <i className={`replay-mark is-${e.kind.toLowerCase()}`} aria-hidden="true" />
            <span>
              <strong>{e.label}</strong>
              {e.detail ? <span className="muted"> {e.detail}</span> : null}
            </span>
          </button>
        </li>
      ))}
    </ol>
  );
}
