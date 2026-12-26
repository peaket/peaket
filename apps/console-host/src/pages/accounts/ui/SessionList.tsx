// SCR-064 고른 계정의 활성 세션. 하나씩 강제 종료를 고를 수 있다.
import { accountName, formatKstDateTime, sessionLabel, type AccountDetail, type AccountSession } from '../model/accounts';

export interface SessionListProps {
  detail: AccountDetail;
  isBusy: boolean;
  onEnd(session: AccountSession): void;
}

export function SessionList({ detail, isBusy, onEnd }: SessionListProps) {
  return (
    <section className="col" style={{ gap: 8 }} aria-labelledby="acc-ss-h">
      <div className="row between">
        <h3 className="t-sm fw-b" id="acc-ss-h">활성 세션</h3>
        <span className="t-xs muted">{detail.sessions.length}개</span>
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
                <span className="t-xs muted">로그인 {formatKstDateTime(s.createdAt)} · 마지막 활동 {formatKstDateTime(s.lastActiveAt)}</span>
              </div>
              <button
                className="btn btn-danger-outline btn-sm"
                type="button"
                aria-label={`${accountName(detail)}의 ${sessionLabel(s)} 세션 강제 종료`}
                onClick={() => onEnd(s)}
                disabled={isBusy}
              >
                강제 종료
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="t-xs muted">강제 종료하면 그 기기에 "보안을 위해 운영자가 로그아웃시켰습니다. 다시 로그인해 주세요"가 보입니다.</p>
    </section>
  );
}
