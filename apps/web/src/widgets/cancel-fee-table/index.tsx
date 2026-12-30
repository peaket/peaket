// 취소 시점별 공제율 표(세로, 시점·공제 두 열, ADR-0695). 공연 상세의 취소·환불 안내, 주문서, 취소 화면이 함께 쓴다.
import { cancelFeeRows } from '@/entities/payment/browser';

export interface CancelFeeTableProps {
  /** 판매자가 정한 공제율 구간. 빈 목록이면 기본 공제표다 */
  refundFees: Parameters<typeof cancelFeeRows>[0];
}

export function CancelFeeTable({ refundFees }: CancelFeeTableProps) {
  return (
    <div className="table-wrap">
      <table className="table dense">
        <caption className="sr-only">취소 시점별 공제율</caption>
        <thead>
          <tr>
            <th scope="col">취소 시점</th>
            <th className="r" scope="col">
              공제
            </th>
          </tr>
        </thead>
        <tbody>
          {cancelFeeRows(refundFees).map((r) => (
            <tr key={r.when}>
              <td>{r.when}</td>
              <td className="r">{r.fee}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
