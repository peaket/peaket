// 2인 승인 요청이 오면 승인할 수 있는 사람에게 바로 알린다(d5 §3.3 '2인 승인 요청은 푸시 팝업', control-tower §12). 어느 화면에 있어도 뜬다.
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { typeLabel } from '@/entities/command';
import { EventName, withEvent } from '@/features/event-picker';
import { useLiveHost, type PendingApproval } from '@/shared/model/live-host';

/** 처음 받은 목록은 이미 '내 승인 대기' 수로 보인다. 그 뒤에 새로 온 것만 알린다 */
function useNewApprovals(): { shown: readonly PendingApproval[]; dismiss(commandId: string): void } {
  const { pending, known } = useLiveHost((s) => s.commands);
  const seen = useRef<Set<string> | null>(null);
  const [newIds, setNewIds] = useState<readonly string[]>([]);
  useEffect(() => {
    if (!known) {
      seen.current = null;
      setNewIds([]);
      return;
    }
    // 같은 명령의 되돌리기 승인은 새 요청이다
    const keys = pending.map((p) => `${p.commandId}:${p.state}`);
    if (seen.current !== null) {
      const fresh = pending.filter((_, i) => !seen.current!.has(keys[i]!)).map((p) => p.commandId);
      if (fresh.length > 0) setNewIds((ids) => [...new Set([...fresh, ...ids])]);
    }
    seen.current = new Set([...(seen.current ?? []), ...keys]);
  }, [pending, known]);
  return { shown: pending.filter((p) => newIds.includes(p.commandId)), dismiss: (commandId) => setNewIds((ids) => ids.filter((id) => id !== commandId)) };
}

export function ApprovalPopup() {
  const { shown, dismiss } = useNewApprovals();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  // 이미 그 명령을 열어 보고 있으면 가리지 않는다
  const waiting = shown.filter((p) => pathname !== `/commands/${p.commandId}`);
  if (waiting.length === 0) return null;
  return (
    <ul className="col" role="alert" aria-label="새 승인 요청" style={{ position: 'fixed', right: 24, top: 72, zIndex: 110, gap: 8, width: 360, maxWidth: 'calc(100vw - 48px)' }}>
      {waiting.map((p) => (
        <li key={p.commandId} className="card pad col" style={{ gap: 8, boxShadow: 'var(--shadow-md)' }}>
          <strong className="t-sm">
            승인 요청: {typeLabel(p.type)}
            {p.state === 'REVERT_PENDING' ? ' 되돌리기' : ''}
          </strong>
          <span className="t-xs muted">{p.eventId ? <EventName eventId={p.eventId} /> : '전체 회차'} · 10분 안에 확인하지 않으면 취소됩니다</span>
          <div className="row" style={{ gap: 8, justifyContent: 'flex-end' }}>
            <button className="btn btn-ghost btn-sm" type="button" onClick={() => dismiss(p.commandId)}>
              나중에
            </button>
            <button
              className="btn btn-primary btn-sm"
              type="button"
              onClick={() => {
                dismiss(p.commandId);
                navigate({ pathname: `/commands/${p.commandId}`, search: withEvent('', p.eventId ?? null) });
              }}
            >
              검토하기
            </button>
          </div>
        </li>
      ))}
    </ul>
  );
}
