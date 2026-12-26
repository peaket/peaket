// SCR-064 고른 계정의 이름·상태와 상세 값. 승인 대기 안내는 그 사이에 넣는다(children).
import type { ReactNode } from 'react';
import { accountName, authenticatorText, designationLabel, formatKstDateTime, isPartnerRole, lockText, roleLabel, statusLabel, statusTone, type AccountDetail } from '../model/accounts';

export interface AccountSummaryProps {
  detail: AccountDetail;
  isSelf: boolean;
  promoterName(id: string | undefined): string;
  children: ReactNode;
}

export function AccountSummary({ detail, isSelf, promoterName, children }: AccountSummaryProps) {
  return (
    <>
      <div className="row between" style={{ gap: 8, alignItems: 'flex-start' }}>
        <div className="col" style={{ gap: 2 }}>
          <strong className="t-lg">{accountName(detail)}</strong>
          <span className="t-xs muted">{detail.emailMasked || '이메일 없음'}</span>
        </div>
        <span className="row wrap" style={{ gap: 4, justifyContent: 'flex-end' }}>
          {isSelf ? <span className="badge badge-outline">본인</span> : null}
          <span className={`badge badge-${statusTone(detail.status)}`}>{statusLabel(detail.status)}</span>
          <span className="badge badge-primary">{roleLabel(detail.role)}</span>
        </span>
      </div>
      {children}
      <dl className="col" style={{ gap: 6 }}>
        <div className="row between"><dt className="t-sm muted">역할</dt><dd className="t-sm">{roleLabel(detail.role)}</dd></div>
        <div className="row between"><dt className="t-sm muted">상태</dt><dd className="t-sm">{statusLabel(detail.status)}</dd></div>
        <div className="row between"><dt className="t-sm muted">잠금</dt><dd className="t-sm" style={{ textAlign: 'right' }}>{lockText(detail)}</dd></div>
        <div className="row between"><dt className="t-sm muted">마지막 로그인</dt><dd className="t-sm">{formatKstDateTime(detail.lastLoginAt)}</dd></div>
        <div className="row between"><dt className="t-sm muted">인증 앱</dt><dd className="t-sm">{authenticatorText(detail)}</dd></div>
        {detail.inviteExpiresAt ? <div className="row between"><dt className="t-sm muted">초대 만료</dt><dd className="t-sm">{formatKstDateTime(detail.inviteExpiresAt)}</dd></div> : null}
        {isPartnerRole(detail.role) ? <div className="row between"><dt className="t-sm muted">소속 파트너</dt><dd className="t-sm" title={detail.promoterId}>{promoterName(detail.promoterId)}</dd></div> : null}
        {detail.removedAt ? <div className="row between"><dt className="t-sm muted">삭제</dt><dd className="t-sm">{formatKstDateTime(detail.removedAt)}</dd></div> : null}
        <div className="row between">
          <dt className="t-sm muted">지정</dt>
          <dd className="t-sm" style={{ textAlign: 'right' }}>
            {detail.designations.length === 0 ? '없음' : detail.designations.map((d) => designationLabel(d)).join(' · ')}
          </dd>
        </div>
      </dl>
    </>
  );
}
