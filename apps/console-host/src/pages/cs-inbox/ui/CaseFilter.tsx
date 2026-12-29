// SCR-045 걸러 보기: 종류·상태·기한과 '종류별 기한' 안내(d5 §7.6). 종류는 그 역할의 목록에 나오는 것만 둔다.
import { kindLabel } from '@/entities/cs-case/kind-label';
import { dueGuideFor, filterKindsFor } from '../model/live';

export interface CaseFilterValue {
  kind: string;
  status: string;
  due: string;
}

export const NO_FILTER: CaseFilterValue = { kind: '', status: '', due: '' };

export function CaseFilter({ filter, role, onFilter }: { filter: CaseFilterValue; role: string; onFilter(next: CaseFilterValue): void }) {
  return (
    <section className="widget cs-inbox-filter" aria-labelledby="h-filter">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="h-filter">
          걸러 보기
        </h2>
      </div>
      <div className="widget-body cs-inbox-filter-fields">
        <label className="field">
          <span className="label">종류</span>
          <select className="input" value={filter.kind} onChange={(e) => onFilter({ ...filter, kind: e.target.value })}>
            <option value="">모든 종류</option>
            {filterKindsFor(role).map((k) => (
              <option key={k} value={k}>
                {kindLabel(k)}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="label">상태</span>
          <select className="input" value={filter.status} onChange={(e) => onFilter({ ...filter, status: e.target.value })}>
            <option value="">해결 안 된 건</option>
            <option value="OPEN">열림</option>
            <option value="IN_PROGRESS">진행 중</option>
            <option value="RESOLVED">해결</option>
          </select>
        </label>
        <label className="field">
          <span className="label">기한</span>
          <select className="input" value={filter.due} onChange={(e) => onFilter({ ...filter, due: e.target.value })}>
            <option value="">모든 기한</option>
            <option value="0">이미 넘긴 건</option>
            <option value="1">1영업일 안</option>
            <option value="3">3영업일 안</option>
            <option value="10">10영업일 안</option>
          </select>
        </label>
        <DueGuide role={role} />
      </div>
    </section>
  );
}

/** 늘 접어 두고, 기한이 궁금할 때만 편다 */
function DueGuide({ role }: { role: string }) {
  return (
    <details className="cs-inbox-due">
      <summary className="t-xs fw-b">종류별 기한</summary>
      <dl className="t-xs">
        {dueGuideFor(role).map(({ due, kinds }) => (
          <div key={due}>
            <dt className="fw-b">{due}</dt>
            <dd className="muted">{kinds}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}
