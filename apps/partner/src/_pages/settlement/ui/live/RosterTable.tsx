// SCR-027 예매자 명단 표. 제3자 제공 동의 범위의 항목만, 서버가 가려 보낸 값 그대로 보인다.
import type { AttendeeRow } from '@/shared/api/partner-live';

export interface RosterTableProps {
  eventName: string;
  rows: readonly AttendeeRow[];
  roundLabelOf: (eventId: string) => string;
}

export function RosterTable({ eventName, rows, roundLabelOf }: RosterTableProps) {
  return (
    <div className="table-wrap table-scroll" role="region" aria-label="예매자 명단 표" tabIndex={0}>
      <table className="table dense">
        <caption className="sr-only">{eventName} 예매자 명단, 동의 범위 항목만 가려서 표시</caption>
        <thead>
          <tr>
            <th scope="col">예매자</th>
            <th scope="col">휴대폰</th>
            <th scope="col">예매번호</th>
            <th scope="col">회차(KST)</th>
            <th scope="col">좌석</th>
            <th scope="col" className="r">
              매수
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.orderId}>
              <td>{r.buyerNameMasked}</td>
              <td className="mono">{r.buyerPhoneMasked}</td>
              <td className="mono">{r.orderId}</td>
              <td className="num">{roundLabelOf(r.eventId)}</td>
              <td>{r.seats.map((s) => s.seatLabel).filter(Boolean).join(', ') || '—'}</td>
              <td className="r">{r.ticketCount}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
