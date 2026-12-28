// 배너·테마 한 줄의 머리: 차례, 표시 상태와 까닭, 위로·아래로·지우기.
import type { HomeStatus } from '../../model/home-layout';
import { HomeStatusBadge } from './HomeStatusBadge';

export interface HomeItemHeadProps {
  /** '배너' 또는 '테마' */
  kind: string;
  index: number;
  count: number;
  status: HomeStatus;
  reason: string | undefined;
  onMove(delta: -1 | 1): void;
  onRemove(): void;
}

export function HomeItemHead({ kind, index, count, status, reason, onMove, onRemove }: HomeItemHeadProps) {
  const name = `${index + 1}번 ${kind}`;
  return (
    <div className="row between wrap" style={{ gap: 8 }}>
      <span className="row" style={{ gap: 6 }}>
        <span className="num fw-b">{index + 1}</span>
        <HomeStatusBadge status={status} />
        {reason ? <span className="t-xs muted">{reason}</span> : null}
      </span>
      <span className="row" style={{ gap: 4 }}>
        <button className="btn btn-ghost btn-sm" type="button" disabled={index === 0} onClick={() => onMove(-1)} aria-label={`${name} 위로`}>
          위
        </button>
        <button className="btn btn-ghost btn-sm" type="button" disabled={index === count - 1} onClick={() => onMove(1)} aria-label={`${name} 아래로`}>
          아래
        </button>
        <button className="btn btn-ghost btn-sm" type="button" onClick={onRemove} aria-label={`${name} 지우기`}>
          지우기
        </button>
      </span>
    </div>
  );
}
