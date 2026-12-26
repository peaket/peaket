// SCR-047 진행 중인 회차 취소·연기 요청 고르기. 요청을 고르지 않았거나 없는 요청일 때 보인다.
import { useNavigate } from 'react-router';
import { kst } from '../model/labels';
import { stateLabel } from '../model/live';
import type { RequestRow } from '../model/use-cancellation-read';

export interface RequestPickerProps {
  rows: readonly RequestRow[];
  /** 주소의 요청을 찾지 못해 온 것인가 */
  isMissing: boolean;
}

export function RequestPicker({ rows, isMissing }: RequestPickerProps) {
  const navigate = useNavigate();
  return (
    <section className="widget" aria-labelledby="h-pick">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="h-pick">
          요청 고르기
        </h2>
      </div>
      <div className="widget-body" style={{ gap: 10 }}>
        {isMissing ? (
          <div className="banner banner-warning" role="alert">
            <div className="banner-body">요청을 찾을 수 없습니다. 목록에서 골라 주세요</div>
          </div>
        ) : null}
        {rows.length === 0 ? <p className="t-sm muted">진행 중인 회차 취소·연기 요청이 없습니다.</p> : null}
        {rows.length > 0 ? (
          <div className="table-wrap">
            <table className="table dense">
              <caption className="sr-only">진행 중인 회차 취소·연기 요청. 요청을 누르면 상세가 열립니다</caption>
              <thead>
                <tr>
                  <th scope="col">요청</th>
                  <th scope="col">상태</th>
                  <th scope="col" className="r">
                    요청 시각
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.requestId}>
                    <td>
                      <button className="link fw-b" type="button" style={{ color: 'inherit' }} onClick={() => navigate(`/cancellations/${r.requestId}`)}>
                        {r.title}
                      </button>
                    </td>
                    <td>{stateLabel(r.status)}</td>
                    <td className="r">{kst(r.requestedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>
    </section>
  );
}
