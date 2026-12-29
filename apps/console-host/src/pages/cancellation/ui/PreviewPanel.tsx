// SCR-047 ③ 미리보기: 판정을 저장하면 서버가 계산한 대상 주문·환급·배상과 결제사별 몫.
import { pgLabel, won } from '../model/labels';
import type { Preview } from '../model/live';

export function PreviewPanel({ preview }: { preview: Preview | null }) {
  return (
    <section className="widget" aria-labelledby="h-preview">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="h-preview">
          ③ 미리보기(아직 환불하지 않음)
        </h2>
      </div>
      <div className="widget-body" style={{ gap: 10 }}>
        {preview ? <PreviewBlock preview={preview} /> : <p className="t-sm muted">미리보기가 없습니다. 판정을 저장하면, 확정했을 때 몇 건에 얼마를 돌려주게 되는지 미리 계산합니다.</p>}
      </div>
    </section>
  );
}

function PreviewBlock({ preview }: { preview: Preview }) {
  return (
    <>
      <p className="t-sm muted">확정하면 이만큼 환불합니다. 숫자가 예상과 다르면 확정하지 말고 판정을 다시 보세요.</p>
      <dl className="kv">
        <dt>대상 주문</dt>
        <dd className="num">{preview.targetOrders.toLocaleString('ko-KR')}건</dd>
        <dt>환급 총액</dt>
        <dd className="num">{won(preview.refundTotal)}</dd>
        <dt>배상 대상</dt>
        <dd className="num">{preview.compensationTargets.toLocaleString('ko-KR')}건</dd>
        <dt>배상 총액</dt>
        <dd className="num">{won(preview.compensationTotal)}</dd>
      </dl>
      {preview.perPg.length > 0 ? (
        <div className="table-wrap">
          <table className="table dense">
            <caption className="sr-only">결제사별 대상 주문과 예상 소요 시간</caption>
            <thead>
              <tr>
                <th scope="col">결제사</th>
                <th scope="col" className="r">
                  주문
                </th>
                <th scope="col" className="r">
                  예상 소요
                </th>
              </tr>
            </thead>
            <tbody>
              {preview.perPg.map((p) => (
                <tr key={p.pg}>
                  <td>{pgLabel(p.pg)}</td>
                  <td className="r">{p.orders.toLocaleString('ko-KR')}</td>
                  <td className="r">{p.estimatedSeconds > 0 ? `약 ${Math.ceil(p.estimatedSeconds / 60)}분` : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {preview.perPg.length > 0 ? <p className="hint">예상 소요는 표 수로 셈한 어림값입니다. 결제사가 느리거나 다른 회차가 판매 중이면 더 걸립니다.</p> : null}
    </>
  );
}
