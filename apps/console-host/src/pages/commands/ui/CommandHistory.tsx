// SCR-030 명령 기록과 걸러 보기. 넓은 화면은 표, 휴대폰은 카드다(d5 §3.9).
import { COMMAND_STATES, COMMAND_TYPES, stateLabel, stateTone, typeLabel } from '@/entities/command';
import { EventName } from '@/features/event-picker';
import { StaffName } from '@/features/staff-name';
import { countText } from '@/shared/lib/count';
import { kstDateTime } from '@/shared/lib/kst';
import type { CommandRow, StateFilter } from '../model/commands';
import type { CommandListState } from '../model/use-command-list';

/** 시스템 자동 조치에는 요청한 계정이 없다 */
function Requester({ row }: { row: CommandRow }) {
  return row.requestedBy.adminAccountId ? <StaffName accountId={row.requestedBy.adminAccountId} /> : row.requestedBy.role === 'system' ? '시스템' : '—';
}

const StateBadge = ({ row }: { row: CommandRow }) => <span className={`badge badge-${stateTone(row.state)}`}>{stateLabel(row.state)}</span>;

interface HistoryTableProps {
  rows: readonly CommandRow[];
  /** viewer는 상세를 열지 못한다 */
  onOpen: ((commandId: string) => void) | null;
}

function OpenButton({ row, onOpen }: { row: CommandRow; onOpen: HistoryTableProps['onOpen'] }) {
  if (!onOpen) return <span className="fw-b">{typeLabel(row.type)}</span>;
  return (
    <button className="cmd-open" type="button" onClick={() => onOpen(row.commandId)}>
      {typeLabel(row.type)}
    </button>
  );
}

function HistoryTable({ rows, onOpen }: HistoryTableProps) {
  return (
    <div className="table-wrap table-scroll">
      <table className="table dense" style={{ minWidth: 760 }}>
        <caption className="sr-only">명령 기록. 명령 이름을 누르면 상세가 열립니다</caption>
        <thead>
          <tr>
            <th scope="col">요청 시각</th>
            <th scope="col">명령</th>
            <th scope="col">상태</th>
            <th scope="col">회차</th>
            <th scope="col">요청</th>
            <th scope="col">사유</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.commandId}>
              <td className="cmd-nowrap">{kstDateTime(row.createdAt)}</td>
              <td className="cmd-nowrap">
                <OpenButton row={row} onOpen={onOpen} />
              </td>
              <td>
                <StateBadge row={row} />
              </td>
              <td className={row.eventId ? 'cmd-event' : undefined}>{row.eventId ? <EventName eventId={row.eventId} /> : '—'}</td>
              <td className="cmd-nowrap">
                <Requester row={row} />
              </td>
              <td className="cmd-reason">{row.reason}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

type HistoryCardsProps = HistoryTableProps;
function HistoryCards({ rows, onOpen }: HistoryCardsProps) {
  return (
    <ul className="cmd-rows" aria-label="명령 기록">
      {rows.map((row) => (
        <li key={row.commandId}>
          <div className="col" style={{ gap: 4, minWidth: 0 }}>
            <OpenButton row={row} onOpen={onOpen} />
            <span className="t-xs muted">
              {kstDateTime(row.createdAt)} · <Requester row={row} />
            </span>
            <span className="t-xs cmd-text">{row.reason}</span>
          </div>
          <StateBadge row={row} />
        </li>
      ))}
    </ul>
  );
}

export interface CommandHistoryProps extends Pick<HistoryTableProps, 'onOpen'> {
  list: CommandListState;
  isPhone: boolean;
  onRetry(): void;
}

export function CommandHistory({ list, isPhone, onOpen, onRetry }: CommandHistoryProps) {
  const { rows, isKnown, isStale, filter, changeFilter, more } = list;
  const Rows = isPhone ? HistoryCards : HistoryTable;
  return (
    <section className="widget" aria-labelledby="h-cmd">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="h-cmd">
          명령 기록 {countText(isKnown, rows.length)}
        </h2>
      </div>
      <div className="widget-body">
        <div className="cmd-filter" role="group" aria-label="명령 기록 거르기">
          <label className="field">
            <span className="label">상태</span>
            <select className="input" value={filter.state} onChange={(e) => changeFilter({ ...filter, state: e.currentTarget.value as StateFilter })}>
              <option value="ALL">모든 상태</option>
              <option value="WAITING">승인을 기다리는 것 모두</option>
              {COMMAND_STATES.map((s) => (
                <option key={s} value={s}>
                  {stateLabel(s)}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="label">명령</span>
            <select className="input" value={filter.type} onChange={(e) => changeFilter({ ...filter, type: e.currentTarget.value })}>
              <option value="ALL">모든 명령</option>
              {COMMAND_TYPES.map((t) => (
                <option key={t} value={t}>
                  {typeLabel(t)}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="label">불러온 기록에서 찾기</span>
            <input className="input" type="search" placeholder="사유나 명령 이름" value={list.query} onChange={(e) => list.setQuery(e.currentTarget.value)} />
          </label>
        </div>
        {isStale ? (
          <div className="banner banner-danger" role="alert">
            <div className="banner-body">{isKnown ? '명령 기록을 다시 읽지 못했습니다. 아래는 앞서 받은 기록입니다.' : '명령 기록을 불러오지 못했습니다.'}</div>
            <button className="btn btn-outline btn-sm" type="button" onClick={onRetry}>
              다시 시도
            </button>
          </div>
        ) : null}
        {!isKnown && !isStale ? (
          <p className="t-sm muted" role="status">
            불러오는 중…
          </p>
        ) : null}
        {isKnown && rows.length === 0 ? <p className="t-sm muted">조건에 맞는 명령이 없습니다.</p> : null}
        {rows.length > 0 ? <Rows rows={rows} onOpen={onOpen} /> : null}
        {list.hasMore ? (
          <div className="row wrap" style={{ gap: 8 }}>
            <button className="btn btn-outline btn-sm" type="button" disabled={more === 'loading'} onClick={() => void list.loadMore()}>
              {more === 'loading' ? '불러오는 중…' : '더 오래된 기록 보기'}
            </button>
            {more === 'failed' ? (
              <span className="error-msg" role="alert">
                더 불러오지 못했습니다. 다시 눌러 주세요
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}
