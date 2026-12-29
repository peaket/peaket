// SCR-031 '명단 다운로드 기록' 탭: 개인정보가 든 자료를 누가 언제 왜 몇 명분 내려받았는지(FR-064, control-tower §7).
// 사유는 텍스트 노드로만 그린다(ASVS 1.2.1). 파트너 계정의 이름은 관제가 읽지 못해 계정 끝자리와 역할로 보인다.
import { useInfiniteQuery } from '@tanstack/react-query';
import { EventName } from '@/features/event-picker';
import { StaffName } from '@/features/staff-name';
import { failureOf } from '@/shared/api/ops-read';
import { kstExact } from '@/shared/lib/kst';
import { downloadRecordsQuery } from '../../model/audit-queries';
import type { DownloadRow } from '../../model/download-records';
import { EventScope } from './EventScope';

interface DownloadTableProps {
  rows: readonly DownloadRow[];
}

const Downloader = ({ row }: { row: DownloadRow }) => (
  <>
    <StaffName accountId={row.accountId} /> <span className="muted">{row.roleLabel}</span>
  </>
);

const DownloadTable = ({ rows }: DownloadTableProps) => (
  <div className="table-wrap table-scroll">
    <table className="table dense" style={{ minWidth: 960 }}>
      <caption className="sr-only">명단 다운로드 기록. 최근 것부터 보입니다</caption>
      <thead>
        <tr>
          <th scope="col">시각</th>
          <th scope="col">내려받은 사람</th>
          <th scope="col">무엇을</th>
          <th scope="col">회차</th>
          <th scope="col" className="r">
            몇 명분
          </th>
          <th scope="col">형식</th>
          <th scope="col">사유</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.recordId}>
            <td className="cmd-nowrap">{kstExact(row.occurredAt)}</td>
            <td className="cmd-nowrap">
              <Downloader row={row} />
            </td>
            <td className="cmd-nowrap">{row.targetLabel}</td>
            <td className={row.eventId ? 'cmd-event' : undefined}>{row.eventId ? <EventName eventId={row.eventId} /> : '—'}</td>
            <td className="r cmd-nowrap">{row.countText}</td>
            <td className="cmd-nowrap">{row.formatLabel}</td>
            <td className="cmd-reason">{row.reason || '사유 없음'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

type DownloadCardsProps = DownloadTableProps;
const DownloadCards = ({ rows }: DownloadCardsProps) => (
  <ul className="cmd-rows" aria-label="명단 다운로드 기록">
    {rows.map((row) => (
      <li key={row.recordId}>
        <div className="col" style={{ gap: 4, minWidth: 0 }}>
          <span className="t-sm fw-b">
            {row.targetLabel} · {row.formatLabel}
          </span>
          <span className="t-xs muted">
            {kstExact(row.occurredAt)} · <Downloader row={row} />
          </span>
          {row.eventId ? (
            <span className="t-xs muted">
              <EventName eventId={row.eventId} />
            </span>
          ) : null}
          <span className="t-xs cmd-text">{row.reason || '사유 없음'}</span>
        </div>
        <span className="badge">{row.countText}</span>
      </li>
    ))}
  </ul>
);

export interface DownloadRecordsPanelProps {
  /** 이 기록을 읽을 수 있는 역할인가. 세션을 아직 모르면 null */
  canRead: boolean | null;
  /** 지켜보는 회차. 고르지 않았으면 모든 회차를 보인다 */
  eventId: string | null;
  isEventOnly: boolean;
  onEventOnly(isEventOnly: boolean): void;
  isPhone: boolean;
}

/** 읽을 수 있는 역할에게만 그린다 */
function DownloadRecords({ eventId, isEventOnly, onEventOnly, isPhone }: Omit<DownloadRecordsPanelProps, 'canRead'>) {
  const isScoped = eventId !== null && isEventOnly;
  const read = useInfiniteQuery(downloadRecordsQuery(isScoped ? eventId : null));
  const rows = read.data ?? [];
  const Rows = isPhone ? DownloadCards : DownloadTable;

  return (
    <>
      <div className="row between wrap" style={{ gap: 12, alignItems: 'end' }}>
        <div className="col" style={{ gap: 4, flex: '1 1 320px' }}>
          <p className="t-sm">예매자 명단이나 배송 명단처럼 개인정보가 든 파일을 누가 언제 왜 내려받았는지 봅니다. 필요 없는 내려받기가 있었는지 확인할 때 씁니다.</p>
          {isScoped ? <p className="t-xs muted">굿즈 배송 명단은 회차에 묶이지 않아 ‘모든 회차’에서만 보입니다.</p> : null}
        </div>
        <EventScope eventId={eventId} allLabel="모든 회차" isEventOnly={isEventOnly} onEventOnly={onEventOnly} />
      </div>
      {read.isPending ? (
        <p className="t-sm muted" role="status">
          명단 다운로드 기록을 불러오는 중…
        </p>
      ) : null}
      {read.isLoadingError ? (
        <div className="banner banner-danger" role="alert">
          <div className="banner-body">{failureOf(read.error).status === 403 ? '명단 다운로드 기록을 볼 권한이 없습니다' : '명단 다운로드 기록을 읽지 못했습니다'}</div>
          <button className="btn btn-outline btn-sm" type="button" onClick={() => void read.refetch()}>
            다시 시도
          </button>
        </div>
      ) : null}
      {rows.length > 0 ? <Rows rows={rows} /> : null}
      {read.data && rows.length === 0 ? (
        <div className="state" role="status">
          <h3 className="t-md">내려받은 기록이 없습니다</h3>
          <p className="t-sm muted">{isScoped ? '이 회차의 명단을 내려받은 사람이 없습니다. 회차를 ‘모든 회차’로 바꾸면 다른 회차의 기록도 볼 수 있습니다.' : '파트너나 관리 계정이 명단을 내려받으면 여기에 남습니다.'}</p>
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
    </>
  );
}

export function DownloadRecordsPanel({ canRead, ...scope }: DownloadRecordsPanelProps) {
  return (
    <section className="widget" aria-labelledby="audit-downloads-h">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="audit-downloads-h">
          명단 다운로드 기록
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
            <p className="t-sm muted">내려받은 사유에 개인정보가 섞일 수 있어 두 역할에게만 보입니다. 확인이 필요하면 운영자나 총괄 책임자에게 요청해 주세요.</p>
          </div>
        ) : null}
        {canRead ? <DownloadRecords {...scope} /> : null}
      </div>
    </section>
  );
}
