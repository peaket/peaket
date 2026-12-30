// [공연 결과]의 수요와 떠난 단계(d5 §6.10, analytics §8.4). 두 판에서 똑같이 보인다.
import type { PartnerSalesReport } from '@/shared/api/partner-live';
import { demandOf, stageRowsOf } from '../../../model/event-result';

function Demand({ report }: { report: PartnerSalesReport }) {
  const demand = demandOf(report);
  return (
    <section className="card pad col" style={{ gap: 8 }} aria-labelledby="res-demand-h">
      <h3 className="t-md fw-b" id="res-demand-h">
        얼마나 원했나
      </h3>
      {demand ? (
        <>
          <p className="t-md">
            <b className="num">{demand.people}</b>이 <b className="num">{demand.seats}</b>을 원했습니다. 좌석 하나에 <b className="num">{demand.perSeat}</b>입니다.
          </p>
          <p className="t-xs muted">같은 사람이 여러 번 들어와도 한 번만 셉니다. 자동으로 접속한 수가 조금 섞였을 수 있습니다.</p>
        </>
      ) : (
        <p className="t-sm muted">이 회차는 원한 사람 수를 셀 수 없습니다.</p>
      )}
    </section>
  );
}

function Stages({ report }: { report: PartnerSalesReport }) {
  const rows = stageRowsOf(report.stages ?? []);
  if (rows.length === 0) return null;
  return (
    <section className="col" style={{ gap: 10 }} aria-labelledby="res-stage-h">
      <h3 className="t-md fw-b" id="res-stage-h">
        어디에서 떠났나
      </h3>
      <div className="table-wrap">
        <table className="table dense">
          <caption className="sr-only">단계마다 남은 수와 떠난 수</caption>
          <thead>
            <tr>
              <th scope="col">단계</th>
              <th scope="col" className="r">
                남은 수
              </th>
              <th scope="col" className="r">
                앞 단계의
              </th>
              <th scope="col" className="r">
                떠난 수
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.label}>
                <th scope="row">{row.label}</th>
                <td className="r num fw-b">{row.count}</td>
                <td className="r num">{row.kept}</td>
                <td className="r num">{row.left}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function DemandAndStages({ report }: { report: PartnerSalesReport }) {
  return (
    <>
      <Demand report={report} />
      <Stages report={report} />
    </>
  );
}
