// 감사 기록 표(SCR-031, d5 §7.4): 시각·행위자·명령·회차·사유·승인자·결과. 휴대폰은 카드로 바꾼다(d5 §3.9).
// 실행 전 모의 결과는 목록 응답에 없어 상세에서 보인다. 사유는 텍스트 노드로만 그린다(ASVS 1.2.1).
import { roleLabel, stateTone } from '@/entities/command';
import { EventName } from '@/features/event-picker';
import { StaffName } from '@/features/staff-name';
import { kstExact } from '@/shared/lib/kst';
import type { AuditRow } from '../../model/audit';

function Actor({ row }: { row: AuditRow }) {
  if (row.actorId === '') return roleLabel(row.actorRole);
  return (
    <>
      <StaffName accountId={row.actorId} /> <span className="muted">{roleLabel(row.actorRole)}</span>
    </>
  );
}

function Approvers({ ids }: { ids: readonly string[] }) {
  if (ids.length === 0) return '—';
  return ids.map((id, i) => (
    <span key={`${id}:${i}`}>
      {i > 0 ? ', ' : ''}
      <StaffName accountId={id} />
    </span>
  ));
}

const ResultBadge = ({ row }: { row: AuditRow }) => <span className={`badge badge-${stateTone(row.state)}`}>{row.result}</span>;

interface RecordTableProps {
  rows: readonly AuditRow[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}

function OpenButton({ row, selectedId, onSelect }: { row: AuditRow } & Omit<RecordTableProps, 'rows'>) {
  return (
    <button className="cmd-open" type="button" aria-current={row.commandId === selectedId ? 'true' : undefined} onClick={() => onSelect(row.commandId)}>
      {row.typeLabel}
    </button>
  );
}

function RecordTable({ rows, ...pick }: RecordTableProps) {
  return (
    <div className="table-wrap table-scroll">
      <table className="table dense" style={{ minWidth: 960 }}>
        <caption className="sr-only">감사 기록. 명령 이름을 누르면 상세가 열립니다</caption>
        <thead>
          <tr>
            <th scope="col">시각</th>
            <th scope="col">행위자</th>
            <th scope="col">명령</th>
            <th scope="col">회차</th>
            <th scope="col">사유</th>
            <th scope="col">승인자</th>
            <th scope="col">결과</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.commandId} className={row.commandId === pick.selectedId ? 'is-selected' : undefined}>
              <td className="cmd-nowrap">{kstExact(row.at)}</td>
              <td className="cmd-nowrap">
                <Actor row={row} />
              </td>
              <td className="cmd-nowrap">
                <OpenButton row={row} {...pick} />
              </td>
              <td className={row.eventId ? 'cmd-event' : undefined}>{row.eventId ? <EventName eventId={row.eventId} /> : '—'}</td>
              <td className="cmd-reason">{row.reason || '사유 없음'}</td>
              <td className="cmd-nowrap">
                <Approvers ids={row.approverIds} />
              </td>
              <td>
                <ResultBadge row={row} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

type RecordCardsProps = RecordTableProps;
function RecordCards({ rows, ...pick }: RecordCardsProps) {
  return (
    <ul className="cmd-rows" aria-label="감사 기록">
      {rows.map((row) => (
        <li key={row.commandId}>
          <div className="col" style={{ gap: 4, minWidth: 0 }}>
            <OpenButton row={row} {...pick} />
            <span className="t-xs muted">
              {kstExact(row.at)} · <Actor row={row} />
            </span>
            <span className="t-xs cmd-text">{row.reason || '사유 없음'}</span>
          </div>
          <ResultBadge row={row} />
        </li>
      ))}
    </ul>
  );
}

export function AuditTable({ isPhone = false, ...props }: RecordTableProps & { isPhone?: boolean }) {
  if (props.rows.length === 0) {
    return (
      <div className="state" role="status">
        <h3 className="t-md">이 기간에 기록이 없습니다</h3>
        <p className="t-sm muted">기간과 거르기를 넓혀 보세요.</p>
      </div>
    );
  }
  return isPhone ? <RecordCards {...props} /> : <RecordTable {...props} />;
}
