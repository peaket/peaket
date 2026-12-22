// 팀 계정 목록(d5 §6.1 ⑨, 보드 SCR-020 isTeam 구역). 데스크톱·태블릿은 표, 휴대폰은 카드 목록(d5 §3.9). 시안과 실제 판이 함께 쓴다.
import type { TeamBadge, TeamRow } from '../model/team-live';

const BADGE_CLASS: Readonly<Record<TeamBadge, string>> = {
  활성: 'badge badge-success',
  '초대 대기': 'badge badge-warning',
  '초대 만료': 'badge',
  잠김: 'badge badge-danger',
};

export function TeamList({ rows, caption }: { rows: readonly TeamRow[]; caption: string }) {
  return (
    <>
      <div className="table-wrap max-md:hidden">
        <table className="table dense">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr>
              <th scope="col">이름</th>
              <th scope="col">이메일</th>
              <th scope="col">역할</th>
              <th scope="col">상태</th>
              <th scope="col">마지막 접속</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="fw-b">
                  <Name row={r} />
                </td>
                <td className="mono">{r.emailMasked}</td>
                <td>{r.roleLabel}</td>
                <td>
                  <Badges row={r} />
                </td>
                <td className="num">{r.lastSeenAt}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="col md:hidden" style={{ gap: 12 }} aria-label={caption}>
        {rows.map((r) => (
          <li key={r.id} className="card col" style={{ padding: '14px 16px', gap: 8 }}>
            <div className="row between" style={{ gap: 8, alignItems: 'flex-start' }}>
              <h2 className="t-md fw-b break-all">
                <Name row={r} />
              </h2>
              <Badges row={r} />
            </div>
            <dl className="kv">
              <dt>이메일</dt>
              <dd className="mono">{r.emailMasked}</dd>
              <dt>역할</dt>
              <dd>{r.roleLabel}</dd>
              <dt>마지막 접속</dt>
              <dd>{r.lastSeenAt}</dd>
            </dl>
          </li>
        ))}
      </ul>
    </>
  );
}

function Name({ row }: { row: TeamRow }) {
  return (
    <>
      {row.name}
      {row.isMe && <span className="t-xs muted fw-r"> (나)</span>}
    </>
  );
}

function Badges({ row }: { row: TeamRow }) {
  return (
    <span className="row" style={{ gap: 4, flex: 'none' }}>
      {row.badges.map((badge) => (
        <span key={badge} className={BADGE_CLASS[badge]}>
          {badge}
        </span>
      ))}
    </span>
  );
}

/** 실무자가 주소를 직접 열었을 때(보드에 없어 CMP-046 모양으로 둔 추천안) */
export function TeamDenied() {
  return (
    <section className="card" aria-labelledby="h-denied">
      <div className="state" style={{ padding: '48px 24px' }}>
        <span className="state-icon is-warning">
          <i className="ic ic-lock" aria-hidden="true" />
        </span>
        <h2 className="t-lg" id="h-denied">
          팀 계정은 파트너 관리자만 볼 수 있습니다
        </h2>
        <p className="t-sm muted">계정 추가·삭제·역할 변경은 파트너 관리자가 PEAKET 운영자에게 요청합니다.</p>
      </div>
    </section>
  );
}
