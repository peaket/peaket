// SCR-046 왼쪽 요청 목록(d5 §7.7): 거르기, 줄, 더 보기. 여러 줄을 골라 한꺼번에 승인하는 자리는 두지 않는다(ADR-0173).
import { useMemo } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { approvalPagesQuery } from '@/shared/api/approvals-query';
import { kstDate, kstDateTime } from '@/shared/lib/kst';
import { kindsFor, LIST_STATUSES, listParamsOf, listSearchOf, SCOPES, type ListFilter, type ListStatus } from '../model/approval-list';
import { KIND_EFFECTS } from '../model/kind-effect';
import { approvalPageOf, isClosed, kindLabel, statusBadge, statusOf, type ApprovalKind, type ApprovalView } from '../model/live';
import { Requester } from './Requester';

export interface ApprovalListProps {
  filter: ListFilter;
  role: string;
  selectedId: string;
  onFilter(next: ListFilter): void;
}

export function ApprovalList({ filter, role, selectedId, onFilter }: ApprovalListProps) {
  const read = useInfiniteQuery(approvalPagesQuery(listParamsOf(filter)));
  const items = useMemo(() => read.data?.pages.flatMap((page) => approvalPageOf(page).items) ?? [], [read.data]);
  const search = listSearchOf(filter);

  return (
    <section className="widget cs-approvals-list" aria-labelledby="approval-list-h">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="approval-list-h">
          요청 목록
        </h2>
      </div>
      <div className="widget-body">
        <ListFilters filter={filter} role={role} onFilter={onFilter} />
        {read.isPending ? (
          <p className="t-sm muted" role="status">
            승인 업무를 불러오는 중…
          </p>
        ) : null}
        {read.isLoadingError ? (
          <div className="state" role="alert">
            <p className="t-sm">승인 업무 목록을 불러오지 못했습니다. 기다리는 업무가 있을 수 있습니다.</p>
            <button className="btn btn-outline btn-sm" type="button" onClick={() => void read.refetch()}>
              목록 다시 불러오기
            </button>
          </div>
        ) : null}
        {read.isRefetchError ? <p className="t-sm tx-danger" role="alert">목록을 새로 읽지 못해 앞서 받은 내용을 보입니다.</p> : null}
        {read.data && items.length === 0 ? <EmptyList filter={filter} onFilter={onFilter} /> : null}
        {items.length > 0 ? (
          <ul className="cs-approvals-rows">
            {items.map((view) => (
              <li key={view.approvalId}>
                <ApprovalRow view={view} to={`/cs/approvals/${view.approvalId}${search}`} isSelected={view.approvalId === selectedId} />
              </li>
            ))}
          </ul>
        ) : null}
        {read.isFetchNextPageError ? <p className="t-sm tx-danger" role="alert">다음 줄을 불러오지 못했습니다. 다시 눌러 주세요.</p> : null}
        {read.hasNextPage ? (
          <button className="btn btn-outline btn-sm" type="button" disabled={read.isFetchingNextPage} onClick={() => void read.fetchNextPage({ cancelRefetch: false })}>
            {read.isFetchingNextPage ? '불러오는 중…' : '더 보기'}
          </button>
        ) : null}
      </div>
    </section>
  );
}

function ListFilters({ filter, role, onFilter }: { filter: ListFilter; role: string; onFilter(next: ListFilter): void }) {
  const isAwaiting = filter.scope === 'awaiting';
  return (
    <div className="cs-approvals-filter">
      <div className="seg" role="group" aria-label="누구의 업무">
        {SCOPES.map(({ key, label }) => (
          <button key={key} className="seg-item" type="button" aria-pressed={filter.scope === key} onClick={() => onFilter({ ...filter, scope: key })}>
            {label}
          </button>
        ))}
      </div>
      <div className="cs-approvals-selects">
        <label className="field">
          <span className="label">종류</span>
          <select className="input" value={filter.kind ?? ''} onChange={(e) => onFilter({ ...filter, kind: (e.target.value || null) as ApprovalKind | null })}>
            <option value="">모든 종류</option>
            {kindsFor(role).map((kind) => (
              <option key={kind} value={kind}>
                {kindLabel(kind)}
              </option>
            ))}
          </select>
        </label>
        {isAwaiting ? null : (
          <label className="field">
            <span className="label">상태</span>
            <select className="input" value={filter.status} onChange={(e) => onFilter({ ...filter, status: e.target.value as ListStatus })}>
              {LIST_STATUSES.map(({ key, label }) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
    </div>
  );
}

function EmptyList({ filter, onFilter }: { filter: ListFilter; onFilter(next: ListFilter): void }) {
  const canWiden = filter.scope !== 'awaiting' && filter.status === 'open';
  return (
    <div className="state" role="status">
      <p className="t-sm">{filter.scope === 'awaiting' ? '내가 승인할 업무가 없습니다.' : '조건에 맞는 승인 업무가 없습니다.'}</p>
      {canWiden ? (
        <button className="btn btn-outline btn-sm" type="button" onClick={() => onFilter({ ...filter, status: 'all' })}>
          끝난 업무까지 보기
        </button>
      ) : null}
    </div>
  );
}

function ApprovalRow({ view, to, isSelected }: { view: ApprovalView; to: string; isSelected: boolean }) {
  const hasAmount = view.amount !== null && view.amount !== 0;
  const effect = KIND_EFFECTS[view.kind];
  return (
    <Link className="cs-approvals-row" to={to} aria-current={isSelected ? 'page' : undefined}>
      <span className="row between" style={{ gap: 8 }}>
        <span className="t-sm fw-b">{kindLabel(view.kind)}</span>
        <span className={statusBadge(view.status)}>{statusOf(view.status)}</span>
      </span>
      {effect ? <span className="t-xs">승인하면 {effect.effect}</span> : null}
      {hasAmount ? <span className="t-sm num">{view.amount?.toLocaleString('ko-KR')}원</span> : null}
      <span className="t-xs muted">
        <Requester view={view} /> · {kstDate(view.requestedAt)}
      </span>
      {view.dueAt && !isClosed(view.status) ? <span className="t-xs muted">승인 기한 {kstDateTime(view.dueAt)}</span> : null}
    </Link>
  );
}
