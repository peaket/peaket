// SCR-032 탭의 목록: 상태 거르기·정렬과 건 줄, 이어 받기.
import { countText } from '@/shared/lib/count';
import { REQUEST_FILTER_GROUPS, TODO_FILTER, type ComplianceTab } from '../model/compliance';
import { rowOf, type ComplianceRowView } from '../model/compliance-list';
import type { ListSort } from '../model/compliance-queries';
import type { ComplianceRead } from '../model/use-compliance-read';

function ComplianceRow({ row, isSelected, onSelect }: { row: ComplianceRowView; isSelected: boolean; onSelect(): void }) {
  return (
    <li>
      <button type="button" className="legal-row" aria-current={isSelected ? 'true' : undefined} onClick={onSelect}>
        <span className="row between" style={{ gap: 6, alignItems: 'flex-start' }}>
          <strong className="t-sm legal-grow">{row.title}</strong>
          <span className={`badge${row.isDone ? '' : ' badge-warning'}`}>{row.status}</span>
        </span>
        <span className={`t-xs ${row.isUrgent ? 'legal-urgent' : 'muted'}`}>{row.detail}</span>
      </button>
    </li>
  );
}

function StatusOptions({ tab }: { tab: ComplianceTab }) {
  if (tab === 'incidents') {
    return (
      <>
        <option value="">전체</option>
        <option value="OPEN">진행 중</option>
        <option value="CLOSED">종결</option>
      </>
    );
  }
  return (
    <>
      <option value={TODO_FILTER}>처리할 건</option>
      <option value="">전체</option>
      {REQUEST_FILTER_GROUPS.map((g) => (
        <optgroup key={g.label} label={g.label}>
          {g.options.map((o) => (
            <option key={o.value} value={o.value}>{`${g.label} · ${o.label}`}</option>
          ))}
        </optgroup>
      ))}
    </>
  );
}

export interface ComplianceListProps {
  tab: ComplianceTab;
  read: ComplianceRead;
  nowMs: number;
  onSelect(id: string): void;
}

export function ComplianceList({ tab, read, nowMs, onSelect }: ComplianceListProps) {
  const { items, hasMore, isLoadingMore, loadMore, selectedId, statusFilter, setStatusFilter, sort, setSort, isListReady, listError } = read;
  return (
    <section className="widget" aria-labelledby="comp-list-h">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="comp-list-h">
          목록
        </h2>
        <span className="badge">{`${countText(isListReady, items.length)}${hasMore ? ' 이상' : ''}`}</span>
      </div>
      <div className="widget-body">
        {/* 접속기록 점검은 달마다 하나라 최근 달부터 온다. 거르거나 정렬할 값이 없다 */}
        {tab === 'access-reviews' ? null : (
          <div className="legal-filter">
            <label className="field">
              <span className="label">상태</span>
              <select className="input" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                <StatusOptions tab={tab} />
              </select>
            </label>
            <label className="field">
              <span className="label">정렬</span>
              <select className="input" value={sort} onChange={(e) => setSort(e.target.value as ListSort)}>
                <option value="DUE_ASC">기한 순</option>
                <option value="LATEST">최근 등록 순</option>
              </select>
            </label>
          </div>
        )}
        {!isListReady && !listError ? (
          <p className="t-sm muted" role="status">
            목록을 불러오는 중…
          </p>
        ) : null}
        {items.length === 0 && isListReady ? (
          <p className="t-sm muted" role="status">
            {statusFilter === TODO_FILTER ? '처리할 건이 없습니다. 끝난 건은 상태를 전체로 바꾸면 보입니다.' : '조건에 맞는 건이 없습니다.'}
          </p>
        ) : null}
        <ul className="legal-rows">
          {items.map((item) => {
            const row = rowOf(tab, item, nowMs);
            return <ComplianceRow key={row.id} row={row} isSelected={selectedId === row.id} onSelect={() => onSelect(row.id)} />;
          })}
        </ul>
        {hasMore ? (
          <button className="btn btn-outline btn-sm" type="button" disabled={isLoadingMore} onClick={loadMore}>
            {isLoadingMore ? '불러오는 중…' : '더 보기'}
          </button>
        ) : null}
      </div>
    </section>
  );
}
