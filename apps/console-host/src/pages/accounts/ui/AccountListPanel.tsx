// SCR-064 관리 계정 목록. 상태로 거르고, 이름을 누르면 그 계정을 고른다. 휴대폰은 표 대신 카드로 보인다(d5 §3.9).
import { kstDateTime } from '@/shared/lib/kst';
import { accountProblemText } from '../model/accounts-api';
import { accountName, authenticatorText, badgeOf, roleLabel, type AccountRow } from '../model/accounts';
import type { AccountList, StatusFilter } from '../model/use-account-list';

export interface AccountListPanelProps {
  list: AccountList;
  isPhone: boolean;
  /** 지금 로그인한 계정('본인' 표시) */
  actorId: string | undefined;
  promoterName(id: string | undefined): string;
  notify(text: string): void;
}

export function AccountListPanel({ list, isPhone, actorId, promoterName, notify }: AccountListPanelProps) {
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
          {group === 'OPS' ? '운영자·CS 계정' : '파트너 계정'} {rows ? `${rows.length}개${read.hasNextPage ? ' 이상' : ''}` : ''}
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
      <AccountListBody list={list} isPhone={isPhone} actorId={actorId} promoterName={promoterName} />
      {rows && read.hasNextPage ? (
        <div className="row" style={{ padding: 12, justifyContent: 'center' }}>
          <button className="btn btn-outline btn-sm" type="button" onClick={() => void loadMore()} disabled={read.isFetchingNextPage}>
            {read.isFetchingNextPage ? '더 불러오는 중…' : '더 불러오기'}
          </button>
        </div>
      ) : null}
      <p className="t-xs muted" style={{ padding: '10px 14px' }}>
        보호 잠금은 재초대로만 풀립니다. 시간 잠금은 본인이 이메일 링크로 풉니다. 이메일은 가린 값만 보입니다.
      </p>
    </section>
  );
}

type AccountListBodyProps = Omit<AccountListPanelProps, 'notify'>;

function AccountListBody({ list, isPhone, ...rest }: AccountListBodyProps) {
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
        <p className="t-sm muted">{list.status === 'ALL' ? '초대를 보내면 이곳에 초대됨 계정이 보입니다.' : '이 상태의 계정이 없습니다. 상태를 바꿔 다시 찾아보세요.'}</p>
      </div>
    );
  }
  return isPhone ? <AccountCards rows={read.data} list={list} {...rest} /> : <AccountTable rows={read.data} list={list} {...rest} />;
}

type AccountTableProps = Omit<AccountListBodyProps, 'isPhone'> & { rows: readonly AccountRow[] };
type AccountCardsProps = AccountTableProps;

function StatusBadge({ account }: { account: AccountRow }) {
  const { label, tone } = badgeOf(account);
  return <span className={`badge badge-${tone}`}>{label}</span>;
}

const SelfBadge = () => <span className="badge badge-outline">본인</span>;

function AccountCards({ rows, list, actorId, promoterName }: AccountCardsProps) {
  return (
    <ul className="accounts-cards">
      {rows.map((a) => (
        <li key={a.adminAccountId}>
          <button className="card" type="button" onClick={() => list.select(a.adminAccountId)}>
            <span className="row between" style={{ gap: 8 }}>
              <span className="fw-b">{accountName(a)}</span>
              <span className="row" style={{ gap: 4 }}>
                {a.adminAccountId === actorId ? <SelfBadge /> : null}
                <StatusBadge account={a} />
              </span>
            </span>
            <span className="t-sm">
              {roleLabel(a.role)}
              {list.group === 'PARTNER' ? ` · ${promoterName(a.promoterId)}` : ''}
            </span>
            <span className="t-xs muted">마지막 로그인 {kstDateTime(a.lastLoginAt)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function AccountTable({ rows, list, actorId, promoterName }: AccountTableProps) {
  return (
    <div className="table-wrap accounts-table">
      <table className="table dense">
        <caption className="sr-only">관리 계정 목록. 이름을 누르면 상세·세션·권한 이력이 열립니다</caption>
        <thead>
          <tr>
            <th scope="col">이름</th>
            <th scope="col">이메일</th>
            <th scope="col">역할</th>
            {list.group === 'PARTNER' ? <th scope="col">소속 파트너</th> : null}
            <th scope="col">상태</th>
            <th scope="col">마지막 로그인</th>
            <th scope="col">인증 앱</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((a) => {
            const isSelected = a.adminAccountId === list.selectedId;
            return (
              <tr key={a.adminAccountId} className={isSelected ? 'is-selected' : undefined}>
                <td>
                  <button className="accounts-name" type="button" onClick={() => list.select(a.adminAccountId)} aria-current={isSelected ? 'true' : undefined}>
                    {accountName(a)}
                  </button>
                  {a.adminAccountId === actorId ? <SelfBadge /> : null}
                </td>
                <td>{a.emailMasked || '—'}</td>
                <td>{roleLabel(a.role)}</td>
                {list.group === 'PARTNER' ? <td>{promoterName(a.promoterId)}</td> : null}
                <td>
                  <StatusBadge account={a} />
                </td>
                <td>{kstDateTime(a.lastLoginAt)}</td>
                <td>{a.status === 'REMOVED' ? '—' : authenticatorText(a)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
