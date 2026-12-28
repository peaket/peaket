// SCR-047 회차 취소·연기 요청 목록. 상태 탭은 주소(?tab=)가 정해, 요청을 열고 닫아도 보던 탭이 남는다.
import { Link, useSearchParams } from 'react-router';
import { countText } from '@/shared/lib/count';
import { kstDateTime } from '@/shared/lib/kst';
import { LIST_LIMIT, REQUEST_TABS, type RequestTab } from '../model/cancellation-queries';
import { kindLabel } from '../model/labels';
import { stateLabel, type RequestRow } from '../model/live';

const EMPTY_TEXT: Record<RequestTab, string> = {
  active: '진행 중인 회차 취소·연기 요청이 없습니다.',
  window: '환급 신청을 받는 연기가 없습니다.',
  done: '끝난 회차 취소·연기 요청이 없습니다.',
};

export interface RequestListProps {
  tab: RequestTab;
  /** 아직 받지 못했으면 undefined */
  rows: readonly RequestRow[] | undefined;
  isLoading: boolean;
  errorText: string | null;
  onRetry(): void;
  selectedId: string;
}

export function RequestList({ tab, rows, isLoading, errorText, onRetry, selectedId }: RequestListProps) {
  const [, setSp] = useSearchParams();
  return (
    <section className="widget" aria-labelledby="h-requests">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="h-requests">
          취소·연기 요청
        </h2>
        <span className="badge">{countText(rows !== undefined, rows?.length ?? 0)}</span>
      </div>
      <div className="widget-body">
        <div className="seg" role="group" aria-label="요청 상태">
          {REQUEST_TABS.map((t) => (
            <button key={t.tab} className="seg-item" type="button" aria-pressed={t.tab === tab} onClick={() => setSp(t.tab === 'active' ? {} : { tab: t.tab }, { replace: true })}>
              {t.label}
            </button>
          ))}
        </div>
        {isLoading ? (
          <p className="t-sm muted" role="status">
            불러오는 중…
          </p>
        ) : null}
        {errorText !== null ? (
          <div className="col" style={{ gap: 8, alignItems: 'flex-start' }}>
            <p className="t-sm" role="alert">
              요청 목록을 읽지 못했습니다. {errorText}
            </p>
            <button className="btn btn-outline btn-sm" type="button" onClick={onRetry}>
              다시 시도
            </button>
          </div>
        ) : null}
        {rows?.length === 0 ? <p className="t-sm muted">{EMPTY_TEXT[tab]}</p> : null}
        {rows && rows.length > 0 ? (
          <ul className="cs-cancel-rows" aria-label="취소·연기 요청">
            {rows.map((r) => (
              <li key={r.requestId}>
                <RequestLink row={r} tab={tab} isSelected={r.requestId === selectedId} />
              </li>
            ))}
          </ul>
        ) : null}
        {rows?.length === LIST_LIMIT ? <p className="t-xs muted">가장 새로운 {LIST_LIMIT}건까지 보입니다.</p> : null}
      </div>
    </section>
  );
}

function RequestLink({ row, tab, isSelected }: { row: RequestRow; tab: RequestTab; isSelected: boolean }) {
  return (
    <Link className="cs-cancel-row" to={`/cancellations/${row.requestId}${tab === 'active' ? '' : `?tab=${tab}`}`} aria-current={isSelected ? 'page' : undefined}>
      <span className="row between" style={{ gap: 8 }}>
        <strong className="t-sm">{row.title ?? '공연 이름을 읽지 못했습니다'}</strong>
        <span className="badge">{stateLabel(row.status)}</span>
      </span>
      <span className="t-xs">{row.startsAt ? `${kstDateTime(row.startsAt)} 회차` : '회차 시각 확인 필요'}</span>
      <span className="t-xs muted">
        {kindLabel(row.kind)} · 요청 {kstDateTime(row.requestedAt)}
      </span>
    </Link>
  );
}
