// SCR-064 관리 계정 목록. 상태로 거르고, 이름을 누르면 그 계정을 고른다.
import { accountProblemText } from '../model/accounts-api';
import { accountName, authenticatorText, designationLabel, formatKstDateTime, lockLabel, lockText, roleLabel, statusLabel, statusTone, type AccountRow } from '../model/accounts';
import type { AccountList, StatusFilter } from '../model/use-account-list';

export interface AccountListPanelProps {
  list: AccountList;
  /** 지금 로그인한 계정('본인' 표시) */
  actorId: string | undefined;
  promoterName(id: string | undefined): string;
  notify(text: string): void;
}

export function AccountListPanel({ list, actorId, promoterName, notify }: AccountListPanelProps) {
  const { group, status, read } = list;
  const rows = read.data;
  const loadMore = async () => {
    const { error, isFetchNextPageError } = await read.fetchNextPage();
    if (isFetchNextPageError) notify(accountProblemText(error));
  };

  return (
    <section className="widget" aria-labelledby="acc-list-h">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="acc-list-h">
          {group === 'OPS' ? '운영자·CS 계정' : '파트너 계정'} {rows ? `${rows.length}개` : ''}
        </h2>
        <div className="actions" style={{ gap: 8 }}>
          <label className="t-xs muted" htmlFor="acc-status">
            상태
          </label>
          <div className="input-group input-group-sm" style={{ width: 150, height: 32 }}>
            <select id="acc-status" value={status} onChange={(e) => list.setStatus(e.currentTarget.value as StatusFilter)}>
              <option value="ALL">전체 상태</option>
              <option value="ACTIVE">활성</option>
              <option value="INVITED">초대됨</option>
              <option value="INVITE_EXPIRED">초대 만료</option>
              <option value="REMOVED">삭제</option>
            </select>
            <i className="ic ic-chevron-down ic-16" aria-hidden="true" />
          </div>
        </div>
      </div>
      <AccountListBody list={list} actorId={actorId} promoterName={promoterName} />
      {rows && read.hasNextPage ? (
        <div className="row" style={{ padding: 12, justifyContent: 'center' }}>
          <button className="btn btn-outline btn-sm" type="button" onClick={() => void loadMore()} disabled={read.isFetchingNextPage}>
            {read.isFetchingNextPage ? '더 불러오는 중…' : '더 불러오기'}
          </button>
        </div>
      ) : null}
      <p className="t-xs muted" style={{ padding: '10px 14px' }}>
        이메일은 가린 값만 보입니다. 초대됨은 비밀번호와 인증 앱을 등록하면 활성이 되고, 보호 잠금은 재초대로만 풀립니다. 삭제한 계정의 권한 말소 내역은 3년 보관합니다.
      </p>
    </section>
  );
}

function AccountListBody({ list, actorId, promoterName }: Omit<AccountListPanelProps, 'notify'>) {
  const { read } = list;
  if (read.isPending) {
    return (
      <p className="t-sm muted" role="status" aria-busy="true" style={{ padding: 16 }}>
        계정 목록을 불러오는 중입니다…
      </p>
    );
  }
  if (!read.data) {
    return (
      <div className="state" style={{ padding: 24 }} role="alert">
        <p className="t-md">{accountProblemText(read.error)}</p>
        <button className="btn btn-secondary" type="button" onClick={() => void read.refetch()}>
          다시 불러오기
        </button>
      </div>
    );
  }
  if (read.data.length === 0) {
    return (
      <div className="state" style={{ padding: 24 }}>
        <p className="t-lg">계정이 없습니다</p>
        <p className="t-sm muted">초대를 보내면 이곳에 초대됨 계정이 보입니다. 상태를 바꿔 다시 찾아볼 수도 있습니다.</p>
      </div>
    );
  }
  return <AccountTable rows={read.data} list={list} actorId={actorId} promoterName={promoterName} />;
}

function AccountTable({ rows, list, actorId, promoterName }: Omit<AccountListPanelProps, 'notify'> & { rows: readonly AccountRow[] }) {
  return (
    <table className="table dense">
      <caption className="sr-only">관리 계정 목록. 이름을 누르면 오른쪽에 상세·세션·권한 이력이 열립니다</caption>
      <thead>
        <tr>
          <th scope="col">이름</th>
          <th scope="col">이메일</th>
          {list.group === 'PARTNER' ? <th scope="col">소속 파트너</th> : null}
          <th scope="col">역할</th>
          <th scope="col">상태</th>
          <th scope="col">잠금</th>
          <th scope="col">지정</th>
          <th scope="col">마지막 로그인</th>
          <th scope="col">인증 앱</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((a) => (
          <tr key={a.adminAccountId} className={a.adminAccountId === list.selectedId ? 'is-selected' : undefined}>
            <td>
              <button
                className="fw-b"
                type="button"
                style={{ color: 'inherit', background: 'none', border: 0, padding: 0 }}
                onClick={() => list.select(a.adminAccountId)}
                aria-current={a.adminAccountId === list.selectedId ? 'true' : undefined}
              >
                {accountName(a)}
              </button>
              {a.adminAccountId === actorId ? <span className="badge badge-outline" style={{ marginLeft: 6 }}>본인</span> : null}
            </td>
            <td>{a.emailMasked || '—'}</td>
            {list.group === 'PARTNER' ? <td title={a.promoterId}>{promoterName(a.promoterId)}</td> : null}
            <td>{roleLabel(a.role)}</td>
            <td>
              <span className={`badge badge-${statusTone(a.status)}`}>{statusLabel(a.status)}</span>
            </td>
            <td>{a.lockKind === 'NONE' ? '—' : <span className="badge badge-danger" title={lockText(a)}>{lockLabel(a.lockKind)}</span>}</td>
            <td>
              {a.designations.length === 0 ? '—' : (
                <span className="row wrap" style={{ gap: 4 }}>
                  {a.designations.map((d) => (
                    <span key={d} className="badge badge-outline" title={designationLabel(d)}>
                      {designationLabel(d)}
                    </span>
                  ))}
                </span>
              )}
            </td>
            <td>{formatKstDateTime(a.lastLoginAt)}</td>
            <td>{authenticatorText(a)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
