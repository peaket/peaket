// SCR-071 머리: 사건 상태·사유 범주·담당·판, 기록 고정, 취소 마감, 양도 잠금 안내, 정상 종료.
import { useState } from 'react';
import { Link } from 'react-router';
import { CaseStatusBadge } from '@peaket/ds/CaseStatusBadge';
import { CancelDeadlineBadge, CopyButton, caseName, lockReleasedNotice, reasonText, shortHash } from '@/entities/fraud-case';
import { EventName } from '@/features/event-picker';
import { StaffName } from '@/features/staff-name';
import { kstDateTime } from '@/shared/lib/kst';
import { activeMembers, type CaseDetail } from '../model/investigation-case';
import type { CaseDesk } from '../model/use-case-desk';
import { ClearanceDialog } from './ClearanceDialog';

export interface CaseHeaderProps {
  detail: CaseDetail;
  desk: CaseDesk;
  now: string;
  isPhone: boolean;
}

/** 취소 마감이 뜻이 있는 동안의 상태. 끝난 사건에는 남은 시간을 보이지 않는다 */
const HAS_DEADLINE: readonly string[] = ['INVESTIGATING', 'APPEAL_PENDING', 'DECISION_PENDING'];

export function CaseHeader({ detail, desk, now, isPhone }: CaseHeaderProps) {
  const [isClearing, setClearing] = useState(false);
  const { caseId, status, snapshot } = detail;
  // 정상 종료는 조사 중에만 한다(C2). 소명 대기 중에는 소명을 인정하거나 계정을 빼서 끝낸다
  const canClear = status === 'INVESTIGATING' && !isPhone;

  return (
    <div className="col" style={{ gap: 12 }}>
      <Link className="link-more t-sm" to={`/investigations?event=${detail.eventId}`} style={{ alignSelf: 'flex-start' }}>
        <i className="ic ic-chevron-left" aria-hidden="true" />
        부정 거래 조사
      </Link>
      <div className="row between wrap" style={{ alignItems: 'flex-start', gap: 12 }}>
        <div className="col" style={{ gap: 6, minWidth: 0 }}>
          <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
            <h1 className="t-xl">사건 작업대</h1>
            <CaseStatusBadge variant="case" value={status} />
          </div>
          <p className="row wrap t-sm" style={{ gap: '4px 12px', alignItems: 'center' }}>
            <span className="row" style={{ gap: 2, alignItems: 'center' }}>{caseName(caseId)}<CopyButton value={caseId} what="사건 번호" /></span>
            <span>사유 범주 <span className="badge badge-outline">{reasonText(detail.reasonCategory)}</span></span>
            <span>담당 <StaffName accountId={detail.assigneeId} /></span>
            <span className="muted">사건 판 {detail.version} · {kstDateTime(detail.createdAt)} 만듦</span>
          </p>
          <p className="row wrap t-sm" style={{ gap: '4px 12px', alignItems: 'center' }}>
            <EventName eventId={detail.eventId} />
            {snapshot ? (
              <span className="row" style={{ gap: 4, alignItems: 'center' }}>
                <span className="muted">기록 고정 판 {snapshot.version}</span>
                <span className="hash">{shortHash(snapshot.invHash)}</span>
                <CopyButton value={snapshot.invHash} what="기록 고정 해시" />
              </span>
            ) : <span className="muted">기록 고정 전</span>}
          </p>
          {HAS_DEADLINE.includes(status) ? (
            <p className="row wrap t-sm" style={{ gap: 6, alignItems: 'center' }}>
              취소 마감 {kstDateTime(detail.cancelDeadlineAt)}
              <CancelDeadlineBadge now={now} deadline={detail.cancelDeadlineAt} long />
            </p>
          ) : null}
        </div>
        {canClear ? <button className="btn btn-outline" type="button" disabled={desk.isBusy} onClick={() => setClearing(true)}>정상 종료</button> : null}
      </div>
      {detail.ruleTrialId ? <p className="banner banner-info" role="note">아직 채택하지 않은 규칙으로 찾은 묶음입니다. 규칙에 걸렸다는 것만으로는 조치할 수 없습니다. 증거를 따로 모아 주세요</p> : null}
      <LockNotice detail={detail} now={now} />
      {isClearing ? <ClearanceDialog detail={detail} desk={desk} onClose={() => setClearing(false)} /> : null}
    </div>
  );
}

/** 양도 잠금이 걸려 있거나, 최대 기한이 지나 풀렸음을 알린다(ADR-0173 결정 3) */
function LockNotice({ detail, now }: { detail: CaseDetail; now: string }) {
  if (!HAS_DEADLINE.includes(detail.status)) return null;
  const members = activeMembers(detail);
  const requested = members.filter((m) => m.lockExpiresAt !== null);
  const expired = requested.filter((m) => Date.parse(m.lockExpiresAt!) <= Date.parse(now));
  const locked = members.filter((m) => m.transferLocked);
  const released = lockReleasedNotice(expired.length, requested.length);
  const lastRelease = locked.map((m) => m.lockExpiresAt).filter((at) => at !== null).sort().at(-1);
  if (!released && locked.length === 0) return null;
  return (
    <div className="banner banner-info" role="note">
      <i className="ic ic-lock" aria-hidden="true" />
      <div className="banner-body col" style={{ gap: 2 }}>
        {locked.length > 0 ? <span>양도 잠금 {locked.reduce((n, m) => n + m.ticketCount, 0)}장 · 늦어도 {kstDateTime(lastRelease)}에 풀립니다</span> : null}
        {released ? <span>{released}</span> : null}
      </div>
    </div>
  );
}
