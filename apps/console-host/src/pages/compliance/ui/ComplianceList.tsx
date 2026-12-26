// SCR-032 탭의 목록: 상태 거르기·정렬·등록 단추와 건 줄.
import { countText } from '@/shared/lib/count';
import { complianceStatusLabel, REQUEST_FILTER_GROUPS, type ComplianceTab } from '../model/compliance';
import type { ListSort } from '../model/compliance-queries';
import { text } from '../model/raw-values';
import type { ComplianceRead } from '../model/use-compliance-read';

type Item = Record<string, unknown>;

const titleOf = (v: Item): string => text(v.agencyName) || text(v.kind) || text(v.period) || text(v.noticeId) || text(v.requestId) || text(v.incidentId);
/** 접속기록 점검 목록 행에도 ID가 있어야 상세를 고를 수 있다(서버 ReviewView.reviewId) */
const idOf = (v: Item): string => text(v.noticeId) || text(v.requestId) || text(v.incidentId) || text(v.reviewId) || text(v.findingId);
/** 통보·자료 요청은 한 목록에 섞여 종류를 앞에 붙인다(use-compliance-read가 같은 꼴로 읽는다) */
const rowIdOf = (tab: ComplianceTab, item: Item): string => (tab === 'requests' ? `${item.noticeId ? 'N:' : 'D:'}${idOf(item)}` : idOf(item));

const isReviewDone = (tab: ComplianceTab, item: Item): boolean => tab === 'access-reviews' && text(item.completedAt) !== '';
const isDone = (tab: ComplianceTab, item: Item): boolean => text(item.status) === 'REFUSED' || text(item.status) === 'CLOSED' || isReviewDone(tab, item);

function rowStatusOf(tab: ComplianceTab, item: Item): string {
  if (tab === 'access-reviews') return isReviewDone(tab, item) ? '완료' : '진행 중';
  if (tab === 'incidents') return complianceStatusLabel('incident', text(item.status));
  return complianceStatusLabel(item.noticeId ? 'notice' : 'data', text(item.status));
}

function ComplianceRow({ tab, item, isSelected, onSelect }: { tab: ComplianceTab; item: Item; isSelected: boolean; onSelect(): void }) {
  return (
    <li>
      <button type="button" className="card-flat pad col" style={{ gap: 2, textAlign: 'left', width: '100%', borderColor: isSelected ? 'var(--color-primary, #2563eb)' : undefined }} aria-current={isSelected ? 'true' : undefined} onClick={onSelect}>
        <span className="row between wrap" style={{ gap: 6 }}>
          <strong className="t-sm">{titleOf(item)}</strong>
          <span className={`badge${isDone(tab, item) ? '' : ' badge-warning'}`}>{rowStatusOf(tab, item)}</span>
        </span>
        <span className="t-xs muted">{text(item.dueAt) || text(item.period) || text(item.kind) || '—'}</span>
      </button>
    </li>
  );
}

export interface ComplianceListProps {
  tab: ComplianceTab;
  read: ComplianceRead;
  canWrite: boolean;
  onSelect(id: string): void;
  onRegister(): void;
}

export function ComplianceList({ tab, read, canWrite, onSelect, onRegister }: ComplianceListProps) {
  const { items, hasMore, selectedId, statusFilter, setStatusFilter, sort, setSort, isListReady, listError } = read;
  return (
    <section className="widget span-4" aria-labelledby="comp-list-h">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="comp-list-h">목록</h2>
        <span className="badge">{countText(isListReady, items.length)}</span>
      </div>
      <div className="widget-body col" style={{ padding: 12, gap: 8 }}>
        <div className="row wrap" style={{ gap: 6 }}>
          <label className="field" style={{ flex: 1 }}>
            <span className="label">상태</span>
            <select className="input" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="">전체</option>
              {tab === 'incidents' ? <><option value="OPEN">진행 중</option><option value="CLOSED">종결</option></> : null}
              {tab === 'requests'
                ? REQUEST_FILTER_GROUPS.map((g) => (
                    <optgroup key={g.label} label={g.label}>
                      {g.options.map((o) => <option key={o.value} value={o.value}>{`${g.label} · ${o.label}`}</option>)}
                    </optgroup>
                  ))
                : null}
            </select>
          </label>
          <label className="field" style={{ minWidth: 130 }}>
            <span className="label">정렬</span>
            <select className="input" value={sort} onChange={(e) => setSort(e.target.value as ListSort)}>
              <option value="DUE_ASC">기한 순</option>
              <option value="LATEST">최근 등록 순</option>
            </select>
          </label>
        </div>
        {canWrite && tab !== 'access-reviews' ? (
          <button className="btn btn-primary btn-sm" type="button" onClick={onRegister}>
            {tab === 'requests' ? '통보·자료 요청 등록' : '보안 사고 등록'}
          </button>
        ) : null}
        {!isListReady && !listError ? <p className="t-sm muted" role="status">목록을 불러오는 중…</p> : null}
        {items.length === 0 && isListReady ? <p className="t-sm muted" role="status">조건에 맞는 건이 없습니다.</p> : null}
        <ul className="col" style={{ gap: 6 }}>
          {items.map((it) => {
            const id = rowIdOf(tab, it);
            return <ComplianceRow key={id} tab={tab} item={it} isSelected={selectedId === id} onSelect={() => onSelect(id)} />;
          })}
        </ul>
        {hasMore ? <p className="t-xs muted">다음 장이 있습니다. 조건을 좁혀 주세요.</p> : null}
      </div>
    </section>
  );
}
