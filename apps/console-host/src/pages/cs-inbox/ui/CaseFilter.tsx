// SCR-045 걸러 보기: 종류·상태·기한.
import { FILTER_KINDS, kindLabel } from '../model/live';

export interface CaseFilterValue {
  kind: string;
  status: string;
  due: string;
}

export function CaseFilter({ filter, onFilter }: { filter: CaseFilterValue; onFilter(next: CaseFilterValue): void }) {
  return (
    <section className="widget cs-inbox-filter" aria-labelledby="h-filter">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="h-filter">
          걸러 보기
        </h2>
      </div>
      <div className="widget-body col" style={{ gap: 10 }}>
        <label className="field">
          <span className="field-label">종류</span>
          <select className="input" value={filter.kind} onChange={(e) => onFilter({ ...filter, kind: e.target.value })}>
            <option value="">모든 종류</option>
            {FILTER_KINDS.map((k) => (
              <option key={k} value={k}>
                {kindLabel(k)}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="field-label">상태</span>
          <select className="input" value={filter.status} onChange={(e) => onFilter({ ...filter, status: e.target.value })}>
            <option value="">해결 안 된 건</option>
            <option value="OPEN">열림</option>
            <option value="IN_PROGRESS">진행 중</option>
            <option value="RESOLVED">해결</option>
          </select>
        </label>
        <label className="field">
          <span className="field-label">기한</span>
          <select className="input" value={filter.due} onChange={(e) => onFilter({ ...filter, due: e.target.value })}>
            <option value="">모든 기한</option>
            <option value="0">이미 넘긴 건</option>
            <option value="1">1영업일 안</option>
            <option value="3">3영업일 안</option>
            <option value="10">10영업일 안</option>
          </select>
        </label>
      </div>
    </section>
  );
}
