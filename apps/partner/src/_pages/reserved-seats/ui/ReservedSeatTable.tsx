// 유보석 목록. 고르는 칸은 selection을 넘긴 화면(파트너 관리자)에만 있다.
import type { ReservedSeat } from '@peaket/api-client/model';
import { kstStamp } from '@/shared/lib/kst';
import { reasonLabelOf } from '../model/reasons';

export interface SeatSelection {
  picked: ReadonlySet<string>;
  toggle: (reservationId: string, isPicked: boolean) => void;
  toggleAll: (isPicked: boolean) => void;
}

export interface ReservedSeatTableProps {
  seats: readonly ReservedSeat[];
  selection?: SeatSelection;
}

export function ReservedSeatTable({ seats, selection }: ReservedSeatTableProps) {
  return (
    <div className="table-wrap table-scroll" role="region" aria-label="유보석 표" tabIndex={0}>
      <table className="table dense max-lg:min-w-[720px]">
        <caption className="sr-only">이 회차에서 일반 판매에서 빼 둔 좌석</caption>
        <thead>
          <tr>
            {selection ? (
              <th scope="col">
                <input type="checkbox" aria-label="보이는 유보석 모두 고르기" checked={seats.length > 0 && seats.every((s) => selection.picked.has(s.reservationId))} onChange={(e) => selection.toggleAll(e.target.checked)} />
              </th>
            ) : null}
            <th scope="col">좌석</th>
            <th scope="col">등급</th>
            <th scope="col">사유</th>
            <th scope="col">메모</th>
            <th scope="col">자동으로 풀 시각</th>
            <th scope="col">초대권</th>
          </tr>
        </thead>
        <tbody>
          {seats.map((s) => (
            <tr key={s.reservationId}>
              {selection ? (
                <td>
                  <input type="checkbox" aria-label={`${s.seatLabel} 고르기`} checked={selection.picked.has(s.reservationId)} onChange={(e) => selection.toggle(s.reservationId, e.target.checked)} />
                </td>
              ) : null}
              <td>{s.seatLabel}</td>
              <td>{s.tierName}</td>
              <td>{reasonLabelOf(s.reason)}</td>
              <td>{s.note ?? '—'}</td>
              <td className="num">{s.releaseAt ? kstStamp(s.releaseAt) : '직접 풀기'}</td>
              <td>{s.invited ? <span className="badge badge-primary">발행함</span> : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
