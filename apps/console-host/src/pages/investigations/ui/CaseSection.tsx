// SCR-070 사건 표와 상태 거르기.
import { Link } from 'react-router';
import { caseFilterLabel, filterCases, type CaseFilter, type CaseRow } from '../model/investigations';
import type { LoadMore } from '../model/use-load-more';
import { MoreButton } from './MoreButton';

export interface CaseSectionProps {
  cases: readonly CaseRow[];
  filter: CaseFilter;
  onFilter: (filter: CaseFilter) => void;
  more: LoadMore;
}

const FILTERS: readonly CaseFilter[] = ['ALL', 'INVESTIGATING', 'APPEAL_PENDING', 'DECISION_PENDING', 'OBJECTED', 'ACTIONED', 'CLEARED'];

export function CaseSection({ cases, filter, onFilter, more }: CaseSectionProps) {
  return (
    <section className="widget">
      <h2 className="t-sm fw-b">사건</h2>
      <select className="input input-sm" value={filter} onChange={(e) => onFilter(e.target.value as CaseFilter)} aria-label="사건 상태">
        {FILTERS.map((f) => <option key={f} value={f}>{caseFilterLabel(f)}</option>)}
      </select>
      <table className="table">
        <tbody>
          {filterCases(cases, filter).map((c) => (
            <tr key={c.caseId}><td><Link to={`/investigations/${c.caseId}`}>{c.caseId}</Link></td><td>{caseFilterLabel(c.status as CaseFilter) ?? c.status}</td><td>{c.accountCount}계정 · {c.ticketCount}장</td></tr>
          ))}
        </tbody>
      </table>
      <MoreButton list="cases" label="사건" more={more} />
    </section>
  );
}
