// SCR-065 공연정보 전송 탭: 이 파트너사의 회차가 공연예술통합전산망에 날마다 전송됐는지 본다(FR-054, ADR-0679). 읽기만 한다.
import { useInfiniteQuery } from '@tanstack/react-query';
import type { OpsKopisReport } from '@peaket/api-client/model';
import { kstDateTime } from '@/shared/lib/kst';
import { failureTextOf, kopisReportsQuery, reportStatusOf } from '../model/kopis-reports';

export function KopisReportsTab({ promoterId }: { promoterId: string }) {
  const read = useInfiniteQuery(kopisReportsQuery(promoterId));
  const rows = read.data ?? [];
  return (
    <section className="col" style={{ gap: 10 }} aria-label="공연정보 전송">
      <p className="t-sm muted">하루치 판매 수를 다음 날 공연예술통합전산망에 보냅니다. 못 보낸 날은 보낼 때까지 자동으로 다시 보내고, 하루를 넘기면 CS 처리함에 올라갑니다.</p>
      {read.isPending ? (
        <p className="t-sm muted" role="status">
          전송 기록을 불러오는 중…
        </p>
      ) : null}
      {read.isLoadingError ? (
        <div className="banner banner-warning" role="alert">
          <div className="banner-body">전송 기록을 읽지 못했습니다</div>
          <button className="btn btn-outline btn-sm" type="button" onClick={() => void read.refetch()}>
            다시 시도
          </button>
        </div>
      ) : null}
      {read.data && rows.length === 0 ? <p className="t-sm muted">아직 전송한 기록이 없습니다. 첫 판매가 있은 다음 날부터 생깁니다.</p> : null}
      {rows.length > 0 ? <ReportTable rows={rows} /> : null}
      {read.hasNextPage ? (
        <button className="btn btn-outline btn-sm" type="button" disabled={read.isFetchingNextPage} onClick={() => void read.fetchNextPage()}>
          {read.isFetchingNextPage ? '불러오는 중…' : '더 보기'}
        </button>
      ) : null}
    </section>
  );
}

const ReportTable = ({ rows }: { rows: readonly OpsKopisReport[] }) => (
  <div className="table-wrap table-scroll">
    <table className="table dense" style={{ minWidth: 720 }}>
      <caption className="sr-only">회차별 1일 전송 기록. 최근 날부터 보입니다</caption>
      <thead>
        <tr>
          <th scope="col">판매한 날</th>
          <th scope="col">회차</th>
          <th scope="col">상태</th>
          <th scope="col">보낸 때</th>
          <th scope="col">보낸 횟수</th>
          <th scope="col">원장 해시</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <ReportRow key={`${r.reportDate}-${r.eventId}`} report={r} />
        ))}
      </tbody>
    </table>
  </div>
);

function ReportRow({ report }: { report: OpsKopisReport }) {
  const status = reportStatusOf(report);
  return (
    <tr>
      <td>{report.reportDate}</td>
      <td>
        {report.title}
        <br />
        <span className="t-xs muted">{kstDateTime(report.startsAt)}</span>
      </td>
      <td>
        <span className={`badge ${status.tone}`}>{status.text}</span>
        {report.failureCode ? <div className="t-xs muted">{failureTextOf(report.failureCode)}</div> : null}
      </td>
      <td>{report.sentAt ? kstDateTime(report.sentAt) : '아직 못 보냄'}</td>
      <td>{report.attempts}번</td>
      <td className="mono" title={report.payloadHash}>
        {report.payloadHash.slice(0, 12)}…
      </td>
    </tr>
  );
}
