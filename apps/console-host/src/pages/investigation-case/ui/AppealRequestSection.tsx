// SCR-071 ④ 소명 요청: 요청 전이면 보내는 단추를, 보낸 뒤면 기한과 잠금을 보인다. 보내기는 확인 대화상자가 한다.
import { useState } from 'react';
import { Widget } from '@peaket/ds/Widget';
import { APPEAL_LOCK_NOTICE, HOLDER_NOTICE, remainingHoursText } from '@/entities/fraud-case';
import { BigScreenNote } from '@/features/screen-access';
import { kstDateTime } from '@/shared/lib/kst';
import { activeMembers, appealTargets, type CaseDetail } from '../model/investigation-case';
import type { CaseDesk } from '../model/use-case-desk';
import { AppealRequestDialog } from './AppealRequestDialog';

export interface AppealRequestSectionProps {
  detail: CaseDetail;
  desk: CaseDesk;
  now: string;
  isPhone: boolean;
}

export function AppealRequestSection({ detail, desk, now, isPhone }: AppealRequestSectionProps) {
  const [isAsking, setAsking] = useState(false);
  const targets = appealTargets(detail);
  const requestedCount = activeMembers(detail).filter((m) => m.appealResult !== 'NOT_REQUESTED').length;
  const isWaiting = detail.status === 'APPEAL_PENDING';
  if (targets.length === 0 && requestedCount === 0) return null;

  return (
    <Widget title="소명 요청">
      {requestedCount > 0 ? (
        <dl className="kv">
          <dt>요청한 계정</dt>
          <dd>{requestedCount}개</dd>
          <dt>소명 기한</dt>
          <dd>{kstDateTime(detail.appealDueAt)}</dd>
        </dl>
      ) : <p className="t-sm">아직 소명을 요청하지 않았습니다. 조치하려면 먼저 소명을 요청하고 기한을 기다립니다.</p>}
      {isWaiting && detail.appealDueAt ? <span className="badge badge-warning" style={{ alignSelf: 'flex-start' }}><i className="ic ic-clock" aria-hidden="true" />{remainingHoursText(now, detail.appealDueAt)}</span> : null}
      {targets.length > 0 && !isPhone ? (
        <>
          {isWaiting ? <p className="t-sm">묶음에 더한 계정 {targets.length}개에 아직 소명을 요청하지 않았습니다.</p> : null}
          <p className="t-xs muted">{APPEAL_LOCK_NOTICE}</p>
          <p className="t-xs muted">돈이 오가지 않은 가족 대리 예매는 부정 예매가 아닙니다</p>
          <p className="t-xs muted">{HOLDER_NOTICE}</p>
          <button className={requestedCount === 0 ? 'btn btn-primary' : 'btn btn-secondary'} type="button" disabled={desk.isBusy} onClick={() => setAsking(true)}>소명 요청 보내기</button>
        </>
      ) : null}
      {targets.length > 0 && isPhone ? <BigScreenNote what="소명 요청은 태블릿이나 데스크톱에서 합니다" /> : null}
      {isAsking ? <AppealRequestDialog detail={detail} desk={desk} onClose={() => setAsking(false)} /> : null}
    </Widget>
  );
}
