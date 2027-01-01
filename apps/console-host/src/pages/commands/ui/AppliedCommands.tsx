// SCR-030 위 줄 '적용 중 명령'(d5 §7.3): 지금 걸려 있는 명령과 저절로 풀리기까지 남은 시간. 누르면 상세에서 되돌리거나 연장한다.
import { EventName } from '@/features/event-picker';
import { formatRemaining } from '../lib/remaining';
import type { ActiveCommands, AppliedLine } from '../model/use-active-commands';

function endText({ type, state, endsAtMs, releaseHold }: AppliedLine, nowMs: number): string {
  if (state === 'REVERT_PENDING') return '되돌리기 승인 대기';
  if (releaseHold) return '정상으로 보이지 않아 멈춘 채로 둠';
  if (endsAtMs === null) return '되돌릴 때까지 이어짐';
  if (endsAtMs <= nowMs) return '풀어도 되는지 확인하는 중';
  const left = formatRemaining(endsAtMs - nowMs);
  return type === 'ADMISSION_TARGET' ? `자동 조절 멈춤 ${left} 남음` : `${left} 남음`;
}

export interface AppliedCommandsProps {
  active: ActiveCommands;
  /** viewer는 상세를 열지 못한다 */
  onOpen: ((commandId: string) => void) | null;
}

export function AppliedCommands({ active, onOpen }: AppliedCommandsProps) {
  const { lines, nowMs, isKnown, isError, reload } = active;
  return (
    <section className="widget" aria-labelledby="h-applied">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="h-applied">
          적용 중 명령
        </h2>
        <span className="actions badge">{isKnown ? `${lines.length}건` : '—'}</span>
      </div>
      {isError ? (
        <div className="widget-body" role="alert">
          <p className="t-sm">적용 중인 명령을 불러오지 못했습니다.</p>
          <button className="btn btn-outline btn-sm" type="button" style={{ alignSelf: 'flex-start' }} onClick={reload}>
            다시 시도
          </button>
        </div>
      ) : null}
      {isKnown && lines.length === 0 ? <p className="widget-body t-sm muted">지금 걸려 있는 명령이 없습니다.</p> : null}
      {!isKnown && !isError ? (
        <p className="widget-body t-sm muted" role="status">
          불러오는 중…
        </p>
      ) : null}
      {lines.length > 0 ? (
        <ul className="cmd-rows">
          {lines.map((c) => (
            <li key={c.commandId}>
              <div className="col" style={{ gap: 2, minWidth: 0 }}>
                <span className="t-sm fw-b">
                  {c.title}
                  {c.summary ? <span className="fw-m"> · {c.summary}</span> : null}
                </span>
                <span className="t-xs muted">
                  {c.eventId ? <EventName eventId={c.eventId} /> : '전체 회차'} · {endText(c, nowMs)}
                </span>
              </div>
              {onOpen ? (
                <button className="btn btn-outline btn-sm" type="button" aria-label={`${c.title} 상세 열기`} onClick={() => onOpen(c.commandId)}>
                  열기
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
