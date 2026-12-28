// SCR-064 고른 계정의 이름·상태와 상세 값. 삭제한 계정은 값을 지웠으므로 안내만 보인다.
import { Link } from 'react-router';
import { kstDateTime } from '@/shared/lib/kst';
import { accountName, accountNotice, authenticatorText, badgeOf, designationLabel, isPartnerRole, roleLabel, type AccountDetail, type AccountRow } from '../model/accounts';
import type { PendingRoleChange } from '../model/use-pending-approval';

export function AccountHead({ account, isSelf }: { account: AccountRow; isSelf: boolean }) {
  const badge = badgeOf(account);
  return (
    <div className="row between" style={{ gap: 8, alignItems: 'flex-start' }}>
      <div className="col" style={{ gap: 2, minWidth: 0 }}>
        <strong className="t-lg">{accountName(account)}</strong>
        <span className="t-xs muted">{account.emailMasked || '—'}</span>
      </div>
      <span className="row wrap" style={{ gap: 4, justifyContent: 'flex-end' }}>
        {isSelf ? <span className="badge badge-outline">본인</span> : null}
        <span className={`badge badge-${badge.tone}`}>{badge.label}</span>
      </span>
    </div>
  );
}

export interface AccountSummaryProps {
  detail: AccountDetail;
  pending: PendingRoleChange | null;
  promoterName(id: string | undefined): string;
}

export function AccountSummary({ detail, pending, promoterName }: AccountSummaryProps) {
  const notice = accountNotice(detail);
  return (
    <>
      {notice ? (
        <div className={`banner banner-${notice.tone}`} role="note">
          <div className="banner-body">
            {notice.text}
            {notice.todo ? <span style={{ display: 'block' }}>{notice.todo}</span> : null}
          </div>
        </div>
      ) : null}
      {pending ? (
        <div className="banner banner-info" role="status">
          <i className="ic ic-clock" aria-hidden="true" />
          <div className="banner-body">
            {pending.requestedRole ? `${roleLabel(pending.requestedRole)} 역할로 바꾸는 요청이 있습니다. ` : ''}다른 commander가 승인 업무에서 승인하면 바뀝니다.
          </div>
          <Link className="btn btn-outline btn-sm" to={`/cs/approvals/${pending.approvalId}`}>
            승인 업무 열기
          </Link>
        </div>
      ) : null}
      {detail.status === 'REMOVED' ? <p className="t-sm muted">삭제한 때 {kstDateTime(detail.removedAt)}</p> : <AccountFacts detail={detail} isRolePending={pending !== null} promoterName={promoterName} />}
    </>
  );
}

function AccountFacts({ detail, isRolePending, promoterName }: { detail: AccountDetail; isRolePending: boolean; promoterName(id: string | undefined): string }) {
  return (
    <dl className="kv">
      <dt>역할</dt>
      <dd>
        {roleLabel(detail.role)}
        {isRolePending ? <span className="badge badge-warning" style={{ marginLeft: 6 }}>commander 변경 승인 대기</span> : null}
      </dd>
      {isPartnerRole(detail.role) ? (
        <>
          <dt>소속 파트너</dt>
          <dd>{promoterName(detail.promoterId)}</dd>
        </>
      ) : (
        <>
          <dt>지정</dt>
          <dd>{detail.designations.length === 0 ? '없음' : detail.designations.map(designationLabel).join(' · ')}</dd>
        </>
      )}
      <dt>인증 앱</dt>
      <dd>{authenticatorText(detail)}</dd>
      <dt>마지막 로그인</dt>
      <dd>{kstDateTime(detail.lastLoginAt)}</dd>
    </dl>
  );
}
