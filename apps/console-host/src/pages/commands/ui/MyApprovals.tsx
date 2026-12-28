// SCR-030 '내 승인 대기'(d5 §7.3 위 줄). 승인할 명령마다 남은 시간을 보이고 승인자 화면으로 연다.
import { typeLabel } from '@/entities/command';
import { EventName } from '@/features/event-picker';
import type { PendingApproval } from '@/shared/model/live-host';
import { formatRemaining } from '../lib/remaining';
import { useNow } from '../model/use-now';

export function MyApprovals({ pending, isKnown, onOpen }: { pending: readonly PendingApproval[]; isKnown: boolean; onOpen(commandId: string): void }) {
  const nowMs = useNow(pending.length > 0);
  return (
    <section className="widget" aria-labelledby="h-approvals">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="h-approvals">
          내 승인 대기
        </h2>
        <span className={`actions badge${pending.length > 0 ? ' badge-warning' : ''}`}>{isKnown ? `${pending.length}건` : '—'}</span>
      </div>
      {pending.length === 0 ? <p className="widget-body t-sm muted">{isKnown ? '승인을 기다리는 명령이 없습니다.' : '아직 받지 못했습니다. 실시간 연결을 기다리는 중입니다.'}</p> : null}
      {pending.length > 0 ? (
        <ul className="cmd-rows">
          {pending.map((p) => {
            const left = Date.parse(p.approvalExpiresAt ?? '') - nowMs;
            return (
              <li key={p.commandId}>
                <div className="col" style={{ gap: 2, minWidth: 0 }}>
                  <span className="t-sm fw-b">
                    {typeLabel(p.type)}
                    {p.state === 'REVERT_PENDING' ? ' 되돌리기' : ''}
                  </span>
                  <span className="t-xs muted">
                    {p.eventId ? <EventName eventId={p.eventId} /> : '전체 회차'}
                    {Number.isFinite(left) ? ` · ${formatRemaining(left)} 남음` : ''}
                  </span>
                </div>
                <button className="btn btn-primary btn-sm" type="button" aria-label={`${typeLabel(p.type)} 검토하기`} onClick={() => onOpen(p.commandId)}>
                  검토
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
