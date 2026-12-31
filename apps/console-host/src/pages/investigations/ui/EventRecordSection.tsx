// SCR-070 ① 회차와 기록 고정 상태, 취소 마감.
import type { UseQueryResult } from '@tanstack/react-query';
import { Skeleton } from '@peaket/ds/Skeleton';
import { CancelDeadlineBadge, CopyButton, shortHash } from '@/entities/fraud-case';
import { EventField, useChooseEvent } from '@/features/event-picker';
import { kstDateTime } from '@/shared/lib/kst';
import { investigationsProblem, nextRemoval, type InvestigationsOverview } from '../model/investigations';

export interface EventRecordSectionProps {
  eventId: string;
  read: UseQueryResult<InvestigationsOverview>;
  now: string;
}

export function EventRecordSection({ eventId, read, now }: EventRecordSectionProps) {
  const chooseEvent = useChooseEvent();
  return (
    <section className="widget" aria-label="회차와 기록 고정">
      <div className="widget-body" style={{ gap: 12 }}>
        <EventField value={eventId} onChange={chooseEvent} />
        {read.isPending ? <Skeleton height={44} /> : null}
        {read.isError ? (
          <div className="banner banner-warning" role="alert">
            <div className="banner-body">{read.data ? '기록 상태를 다시 읽지 못해 앞서 받은 값을 보이고 있습니다.' : `기록 상태와 요약을 불러오지 못했습니다. ${investigationsProblem(read.error)}`}</div>
            <button className="btn btn-outline btn-sm" type="button" onClick={() => void read.refetch()}>다시 시도</button>
          </div>
        ) : null}
        {read.data ? <RecordStatus overview={read.data} now={now} /> : null}
      </div>
    </section>
  );
}

function RecordStatus({ overview, now }: { overview: InvestigationsOverview; now: string }) {
  const { snapshot, latestRun, cancelDeadlineAt } = overview;
  const isDeadlinePassed = cancelDeadlineAt !== null && Date.parse(cancelDeadlineAt) <= Date.parse(now);
  return (
    <>
      <div className="row wrap" style={{ gap: '8px 16px', alignItems: 'center' }}>
        <span className="row wrap t-sm" style={{ gap: 6, alignItems: 'center' }}>
          <span className="muted">기록 고정</span>
          <SnapshotBadge snapshot={snapshot} />
          {snapshot ? kstDateTime(snapshot.frozenAt) : '온세일 윈도우가 끝나면 고정합니다'}
        </span>
        {snapshot ? (
          <span className="row t-sm" style={{ gap: 4, alignItems: 'center' }}>
            <span className="muted">해시</span>
            <span className="hash">{shortHash(snapshot.invHash)}</span>
            <CopyButton value={snapshot.invHash} what="기록 고정 해시" />
          </span>
        ) : null}
        {latestRun ? <span className="t-sm muted">후보 계산 판 {latestRun.generation}</span> : null}
        {cancelDeadlineAt ? (
          <span className="row wrap t-sm" style={{ gap: 6, alignItems: 'center' }}>
            취소 마감 {kstDateTime(cancelDeadlineAt)}
            <CancelDeadlineBadge now={now} deadline={cancelDeadlineAt} long />
          </span>
        ) : null}
      </div>
      <RemovalStatus overview={overview} now={now} />
      {snapshot?.late ? <p className="t-sm tx-warning">적재가 30분 안에 끝나지 않아 그대로 고정했습니다. 늦게 들어온 기록은 다음 판에 들어갑니다</p> : null}
      {isDeadlinePassed ? <p className="banner banner-info" role="note">표 취소는 더 요청할 수 없습니다. 이용 제한만 요청할 수 있습니다</p> : null}
    </>
  );
}

/** 다음에 무엇을 언제 지우는지. 7일 안이면 필요한 사건의 증거 묶음을 먼저 만들게 알린다 */
function RemovalStatus({ overview, now }: { overview: InvestigationsOverview; now: string }) {
  const removal = nextRemoval(overview, now);
  if (!removal) return null;
  if (!removal.isSoon) return <p className="t-sm muted">{kstDateTime(removal.at)}에 {removal.what}을 지웁니다</p>;
  return <p className="banner banner-warning" role="status">{kstDateTime(removal.at)}에 {removal.what}을 지웁니다. 필요한 사건은 그 전에 증거 묶음을 만드세요</p>;
}

function SnapshotBadge({ snapshot }: { snapshot: InvestigationsOverview['snapshot'] }) {
  if (!snapshot) return <span className="badge badge-outline">고정 전</span>;
  if (snapshot.late) return <span className="badge badge-warning"><i className="ic ic-alert" aria-hidden="true" />늦은 적재 · 판 {snapshot.version}</span>;
  return <span className="badge badge-success"><i className="ic ic-lock" aria-hidden="true" />고정됨 · 판 {snapshot.version}</span>;
}
