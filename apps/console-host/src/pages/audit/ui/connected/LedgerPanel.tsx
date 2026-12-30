// SCR-031 '모든 기록' 탭: 운영 명령뿐 아니라 승인·계정·열람·법정 조치까지 감사 원장의 모든 줄을 기간·종류·행위자로 찾는다(FR-031, ADR-0679).
// 조사·법정 조치·열람 기록의 사유는 서버가 주지 않는다. 원문은 총괄 책임자가 사유를 적어 내보낼 때만 나간다.
import { useInfiniteQuery } from '@tanstack/react-query';
import { StaffName } from '@/features/staff-name';
import { failureOf } from '@/shared/api/ops-read';
import { kstExact } from '@/shared/lib/kst';
import { auditLedgerQuery } from '../../model/audit-queries';
import { CATEGORIES, periodProblemOf, type LedgerFilter, type LedgerRow } from '../../model/ledger';
import { useLedgerExport } from '../../model/use-ledger-export';
import { LedgerExportDialog } from './LedgerExportDialog';

interface LedgerTableProps {
  rows: readonly LedgerRow[];
  /** 이 사람의 기록만 보기 */
  onActor(actorId: string): void;
}

function Actor({ row, onActor }: { row: LedgerRow; onActor(actorId: string): void }) {
  const { actorId } = row;
  if (actorId === null) return <span className="muted">시스템</span>;
  return (
    <>
      <button className="btn btn-text" type="button" title="이 사람의 기록만 보기" onClick={() => onActor(actorId)}>
        <StaffName accountId={actorId} />
      </button>{' '}
      <span className="muted">{row.roleLabel}</span>
    </>
  );
}

const LedgerTable = ({ rows, onActor }: LedgerTableProps) => (
  <div className="table-wrap table-scroll">
    <table className="table dense" style={{ minWidth: 960 }}>
      <caption className="sr-only">감사 원장의 모든 기록. 최근 것부터 보입니다</caption>
      <thead>
        <tr>
          <th scope="col" className="r">
            번호
          </th>
          <th scope="col">시각</th>
          <th scope="col">한 일</th>
          <th scope="col">종류</th>
          <th scope="col">한 사람</th>
          <th scope="col">대상 번호</th>
          <th scope="col">사유</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.seq}>
            <td className="r cmd-nowrap">{row.seq.toLocaleString('ko-KR')}</td>
            <td className="cmd-nowrap">{kstExact(row.recordedAt)}</td>
            <td className="cmd-nowrap">{row.label}</td>
            <td className="cmd-nowrap">{row.categoryLabel}</td>
            <td className="cmd-nowrap">
              <Actor row={row} onActor={onActor} />
            </td>
            <td className="cmd-nowrap" title={row.recordId}>
              …{row.recordId.slice(-12)}
            </td>
            <td className="cmd-reason">{row.reason || '—'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

type LedgerCardsProps = LedgerTableProps;
const LedgerCards = ({ rows, onActor }: LedgerCardsProps) => (
  <ul className="cmd-rows" aria-label="감사 원장의 모든 기록">
    {rows.map((row) => (
      <li key={row.seq}>
        <div className="col" style={{ gap: 4, minWidth: 0 }}>
          <span className="t-sm fw-b">{row.label}</span>
          <span className="t-xs muted">
            {kstExact(row.recordedAt)} · <Actor row={row} onActor={onActor} />
          </span>
          {row.reason ? <span className="t-xs cmd-text">{row.reason}</span> : null}
        </div>
        <span className="badge">{row.categoryLabel}</span>
      </li>
    ))}
  </ul>
);

interface LedgerFilterBarProps {
  filter: LedgerFilter;
  onFilter(filter: LedgerFilter): void;
}

function LedgerFilterBar({ filter, onFilter }: LedgerFilterBarProps) {
  const set = (changed: Partial<LedgerFilter>) => onFilter({ ...filter, ...changed });
  return (
    <div className="cmd-filter" role="group" aria-label="모든 기록 거르기">
      <label className="field">
        <span className="label">시작 날짜</span>
        <input className="input" type="date" value={filter.fromDate} onChange={(e) => set({ fromDate: e.target.value })} />
      </label>
      <label className="field">
        <span className="label">끝 날짜</span>
        <input className="input" type="date" value={filter.toDate} onChange={(e) => set({ toDate: e.target.value })} />
      </label>
      <label className="field">
        <span className="label">종류</span>
        <select className="input" value={filter.category} onChange={(e) => set({ category: e.target.value as LedgerFilter['category'] })}>
          <option value="ALL">모든 종류</option>
          {CATEGORIES.map((c) => (
            <option key={c.key} value={c.key}>
              {c.label}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span className="label">누가</span>
        <select className="input" value={filter.actorKind} onChange={(e) => set({ actorKind: e.target.value as LedgerFilter['actorKind'], actorId: null })}>
          <option value="ALL">사람과 시스템</option>
          <option value="PERSON">사람</option>
          <option value="SYSTEM">시스템</option>
        </select>
      </label>
      {filter.actorId === null ? null : (
        <button className="btn btn-outline btn-sm" type="button" onClick={() => set({ actorId: null })}>
          <StaffName accountId={filter.actorId} />의 기록만 보는 중 · 모두 보기
        </button>
      )}
    </div>
  );
}

/** 대화상자에 적는 '무엇을 내보내는가' */
function scopeOf({ fromDate, toDate, category, actorKind, actorId }: LedgerFilter): string {
  const kind = CATEGORIES.find((c) => c.key === category)?.label ?? '모든 종류';
  const who = actorId !== null ? '고른 한 사람' : { ALL: '사람과 시스템', PERSON: '사람', SYSTEM: '시스템' }[actorKind];
  return `${fromDate} ~ ${toDate} · ${kind} · ${who}`;
}

export interface LedgerPanelProps extends LedgerFilterBarProps {
  /** 이 기록을 읽을 수 있는 역할인가. 세션을 아직 모르면 null */
  canRead: boolean | null;
  /** 원문을 내보낼 수 없는 까닭. 낼 수 있으면 null */
  exportBlock: string | null;
  isPhone: boolean;
}

function Ledger({ filter, onFilter, exportBlock, isPhone }: Omit<LedgerPanelProps, 'canRead'>) {
  const problem = periodProblemOf(filter);
  const read = useInfiniteQuery({ ...auditLedgerQuery(filter), enabled: problem === null });
  const ledgerExport = useLedgerExport(filter);
  const rows = read.data ?? [];
  const Rows = isPhone ? LedgerCards : LedgerTable;
  return (
    <>
      <p className="t-sm">승인, 계정, 열람, 법정 조치처럼 운영 명령이 아닌 기록까지 모두 찾습니다. 조사와 법정 조치, 열람 기록의 사유는 여기서 보이지 않습니다.</p>
      <LedgerFilterBar filter={filter} onFilter={onFilter} />
      <div className="row wrap" style={{ gap: 8 }}>
        {exportBlock === null ? (
          <button className="btn btn-outline btn-sm" type="button" disabled={problem !== null} onClick={ledgerExport.open}>
            이 조건으로 내보내기
          </button>
        ) : (
          <span className="t-xs muted">{exportBlock}</span>
        )}
      </div>
      {ledgerExport.notice ? (
        <div className="banner banner-success" role="status">
          <div className="banner-body">{ledgerExport.notice}</div>
        </div>
      ) : null}
      {problem ? (
        <p className="error-msg" role="alert">
          {problem}
        </p>
      ) : null}
      {problem === null && read.isPending ? (
        <p className="t-sm muted" role="status">
          감사 원장을 불러오는 중…
        </p>
      ) : null}
      {problem === null && read.isLoadingError ? (
        <div className="banner banner-danger" role="alert">
          <div className="banner-body">{failureOf(read.error).status === 403 ? '감사 원장을 볼 권한이 없습니다' : '감사 원장을 읽지 못했습니다'}</div>
          <button className="btn btn-outline btn-sm" type="button" onClick={() => void read.refetch()}>
            다시 시도
          </button>
        </div>
      ) : null}
      {rows.length > 0 ? <Rows rows={rows} onActor={(actorId) => onFilter({ ...filter, actorId, actorKind: 'ALL' })} /> : null}
      {read.data && rows.length === 0 ? (
        <div className="state" role="status">
          <h3 className="t-md">이 조건에 맞는 기록이 없습니다</h3>
          <p className="t-sm muted">기간을 넓히거나 종류를 ‘모든 종류’로 바꿔 보세요.</p>
        </div>
      ) : null}
      {read.hasNextPage ? (
        <div className="row wrap" style={{ gap: 8 }}>
          <button className="btn btn-outline btn-sm" type="button" disabled={read.isFetchingNextPage} onClick={() => void read.fetchNextPage()}>
            {read.isFetchingNextPage ? '불러오는 중…' : '더 보기'}
          </button>
          {read.isFetchNextPageError ? (
            <span className="error-msg" role="alert">
              더 불러오지 못했습니다. 다시 눌러 주세요
            </span>
          ) : null}
        </div>
      ) : null}
      {ledgerExport.isOpen ? (
        <LedgerExportDialog scope={scopeOf(filter)} busy={ledgerExport.isBusy} error={ledgerExport.error} onConfirm={(reason) => void ledgerExport.send(reason)} onClose={ledgerExport.close} />
      ) : null}
    </>
  );
}

export function LedgerPanel({ canRead, ...ledger }: LedgerPanelProps) {
  return (
    <section className="widget" aria-labelledby="audit-ledger-h">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="audit-ledger-h">
          모든 기록
        </h2>
      </div>
      <div className="widget-body">
        {canRead === null ? (
          <p className="t-sm muted" role="status">
            내 권한을 확인하는 중…
          </p>
        ) : null}
        {canRead === false ? (
          <div className="state">
            <h3 className="t-md">운영자·총괄 책임자만 볼 수 있습니다</h3>
            <p className="t-sm muted">승인 사유와 계정 변경 내역이 함께 있어 두 역할에게만 보입니다. 확인이 필요하면 운영자나 총괄 책임자에게 요청하세요.</p>
          </div>
        ) : null}
        {canRead ? <Ledger {...ledger} /> : null}
      </div>
    </section>
  );
}
