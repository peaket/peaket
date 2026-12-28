// SCR-070 ③ 사건: 상태로 거르기와 표. 줄을 누르면 사건 작업대(SCR-071)로 간다.
import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { CASE_STATUS, CaseStatusBadge } from '@peaket/ds/CaseStatusBadge';
import { Widget } from '@peaket/ds/Widget';
import { CancelDeadlineBadge, cancelDeadlineNotice, caseName, reasonText, remainingHoursText } from '@/entities/fraud-case';
import { StaffName } from '@/features/staff-name';
import { kstDateTime } from '@/shared/lib/kst';
import { fraudCasesQuery } from '../model/investigation-queries';
import type { CaseFilter, CaseRow, CaseStatus, InvestigationsOverview } from '../model/investigations';
import { ListReading } from './ListReading';

export interface CaseSectionProps {
  eventId: string;
  overview: InvestigationsOverview | null;
  now: string;
  isPhone: boolean;
}

const STATUSES: readonly CaseStatus[] = ['INVESTIGATING', 'APPEAL_PENDING', 'DECISION_PENDING', 'OBJECTED', 'ACTIONED', 'CLEARED', 'REVERSED'];
/** 아직 결정하지 않은 상태. 취소 마감이 뜻이 있는 것은 이때뿐이다 */
const UNDECIDED: readonly CaseStatus[] = ['INVESTIGATING', 'APPEAL_PENDING', 'DECISION_PENDING'];

export function CaseSection({ eventId, overview, now, isPhone }: CaseSectionProps) {
  const [filter, setFilter] = useState<CaseFilter>('ALL');
  const read = useInfiniteQuery(fraudCasesQuery(eventId, filter));
  const cases = read.data ?? [];
  const countOf = (f: CaseFilter): string => {
    if (!overview) return '';
    return ` ${f === 'ALL' ? overview.summary.caseCount : (overview.summary.byStatus[f] ?? 0)}`;
  };

  return (
    <Widget title="사건" bodyGap={12}>
      <div className="row wrap" style={{ gap: 6 }} role="group" aria-label="사건 상태로 거르기">
        {(['ALL', ...STATUSES] as const).map((f) => (
          <button key={f} className={f === filter ? 'chip chip-sm is-selected' : 'chip chip-sm'} type="button" aria-pressed={f === filter} onClick={() => setFilter(f)}>
            {f === 'ALL' ? '전체' : CASE_STATUS[f].label}{countOf(f)}
          </button>
        ))}
      </div>
      <ListReading label="사건" read={read}>
        {cases.length === 0 ? <p className="t-sm muted">{filter === 'ALL' ? '아직 사건이 없습니다. 후보 묶음에서 사건을 만들 수 있습니다' : '이 상태의 사건이 없습니다'}</p> : null}
        {cases.length > 0 && isPhone ? <ul className="col" style={{ gap: 8 }} aria-label="사건">{cases.map((c) => <CaseCard key={c.caseId} row={c} now={now} />)}</ul> : null}
        {cases.length > 0 && !isPhone ? <CaseTable cases={cases} now={now} /> : null}
      </ListReading>
    </Widget>
  );
}

function CancelDeadline({ row, now }: { row: CaseRow; now: string }) {
  if (!UNDECIDED.includes(row.status) || row.cancelDeadlineAt === '') return <span className="muted">—</span>;
  return <CancelDeadlineBadge now={now} deadline={row.cancelDeadlineAt} />;
}

function appealDueText(row: CaseRow, now: string): string {
  if (!row.appealDueAt) return row.status === 'INVESTIGATING' ? '요청 전' : '—';
  return row.status === 'APPEAL_PENDING' ? `${kstDateTime(row.appealDueAt)}\n${remainingHoursText(now, row.appealDueAt)}` : kstDateTime(row.appealDueAt);
}

function CaseTable({ cases, now }: { cases: readonly CaseRow[]; now: string }) {
  return (
    <div className="table-wrap table-scroll">
      <table className="table dense" style={{ minWidth: 740 }}>
        <caption className="sr-only">사건 목록</caption>
        <thead>
          <tr>
            <th scope="col">사건</th>
            <th scope="col">상태</th>
            <th scope="col">사유 범주</th>
            <th scope="col">계정·표</th>
            <th scope="col">담당</th>
            <th scope="col">소명 기한</th>
            <th scope="col">취소 마감까지</th>
          </tr>
        </thead>
        <tbody>
          {cases.map((c) => (
            <tr key={c.caseId}>
              <td className="nowrap">
                {isUrgent(c, now) ? <><i className="ic ic-alert tx-danger" aria-hidden="true" /><span className="sr-only">취소 마감이 가까운데 결정되지 않은 사건 · </span></> : null}
                <Link className="link-more" to={`/investigations/${c.caseId}`}>{caseName(c.caseId)}</Link>
              </td>
              <td><CaseStatusBadge variant="case" value={c.status} /></td>
              <td>{reasonText(c.reasonCategory)}</td>
              <td className="nowrap">{c.accountCount}계정 · {c.ticketCount}장</td>
              <td className="nowrap"><StaffName accountId={c.assigneeId} /></td>
              <td className="t-xs fraud-due">{appealDueText(c, now)}</td>
              <td><CancelDeadline row={c} now={now} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** 취소 마감 2시간 안인데 아직 결정하지 않은 사건(d5 §7.18 '취소 마감 2시간 전') */
const isUrgent = (c: CaseRow, now: string): boolean => UNDECIDED.includes(c.status) && c.cancelDeadlineAt !== '' && cancelDeadlineNotice(now, c.cancelDeadlineAt).tone === 'danger';

function CaseCard({ row, now }: { row: CaseRow; now: string }) {
  return (
    <li className="card-flat pad col" style={{ gap: 6 }}>
      <span className="row between" style={{ gap: 8 }}>
        <Link className="link-more" to={`/investigations/${row.caseId}`}>{caseName(row.caseId)}<i className="ic ic-chevron-right" aria-hidden="true" /></Link>
        <CaseStatusBadge variant="case" value={row.status} />
      </span>
      <span className="t-sm">{row.accountCount}계정 · {row.ticketCount}장</span>
      {UNDECIDED.includes(row.status) ? <span className="row t-xs" style={{ gap: 6, alignItems: 'center' }}><span className="muted">취소 마감</span><CancelDeadline row={row} now={now} /></span> : null}
    </li>
  );
}
