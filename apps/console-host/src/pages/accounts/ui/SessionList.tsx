// SCR-064 고른 계정의 활성 세션. 하나씩 강제 종료를 고를 수 있다.
import { kstDateTime } from '@/shared/lib/kst';
import { accountName, sessionLabel, type AccountDetail, type AccountSession } from '../model/accounts';

export interface SessionListProps {
  detail: AccountDetail;
  /** 지금 끊을 수 있는가(다른 쓰기가 가는 중이면 아니다) */
  canEnd: boolean;
  /** 세션 하나를 끊는다. null이면 모두 끊는다 */
  onEnd(session: AccountSession | null): void;
}

export function SessionList({ detail, canEnd, onEnd }: SessionListProps) {
  return (
    <section className="col" style={{ gap: 8 }} aria-labelledby="acc-ss-h">
      <div className="row between">
        <h3 className="t-sm fw-b" id="acc-ss-h">활성 세션 {detail.sessions.length}개</h3>
        {detail.sessions.length > 0 ? (
          <button className="btn btn-danger-outline btn-sm" type="button" onClick={() => onEnd(null)} disabled={!canEnd}>
            모든 세션 강제 종료
          </button>
        ) : null}
      </div>
      {detail.sessions.length === 0 ? (
        <p className="t-sm muted">활성 세션이 없습니다.</p>
      ) : (
        <ul className="col" style={{ gap: 6 }}>
          {detail.sessions.map((s) => (
            <li key={s.sessionId} className="card row" style={{ gap: 10, padding: '8px 10px' }}>
              <i className="ic ic-globe ic-16 muted" aria-hidden="true" />
              <div className="col grow" style={{ gap: 2 }}>
                <span className="t-sm fw-b">{sessionLabel(s)}</span>
                <span className="t-xs muted">로그인 {kstDateTime(s.createdAt)} · 마지막 활동 {kstDateTime(s.lastActiveAt)}</span>
              </div>
              <button
                className="btn btn-danger-outline btn-sm"
                type="button"
                aria-label={`${accountName(detail)}의 ${sessionLabel(s)} 세션 강제 종료`}
                onClick={() => onEnd(s)}
                disabled={!canEnd}
              >
                강제 종료
              </button>
            </li>
          ))}
        </ul>
      )}
      {detail.sessions.length > 0 ? <p className="t-xs muted">강제 종료하면 그 기기에 "보안을 위해 운영자가 로그아웃시켰습니다. 다시 로그인해 주세요"가 보입니다. 다시 인증하지 않고 바로 끊습니다.</p> : null}
    </section>
  );
}
