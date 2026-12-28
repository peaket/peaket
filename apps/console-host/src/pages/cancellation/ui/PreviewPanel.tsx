// SCR-047 ③ 미리보기: 판정을 저장하면 서버가 계산한 대상 주문·환급·배상과 결제사별 몫.
import { pgLabel, won } from '../model/labels';
import type { Preview } from '../model/live';

export function PreviewPanel({ preview }: { preview: Preview | null }) {
  return (
    <section className="widget" aria-labelledby="h-preview">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="h-preview">
          ③ 미리보기
        </h2>
      </div>
      <div className="widget-body" style={{ gap: 10 }}>
        {preview ? <PreviewBlock preview={preview} /> : <p className="t-sm muted">미리보기가 없습니다. 판정을 저장하면 계산합니다.</p>}
      </div>
    </section>
  );
}

function PreviewBlock({ preview }: { preview: Preview }) {
  return (
    <>
      <dl className="kv">
        <dt>대상 주문</dt>
        <dd className="num">{preview.targetOrders.toLocaleString('ko-KR')}건</dd>
        <dt>환급 총액</dt>
        <dd className="num">{won(preview.refundTotal)}</dd>
        <dt>배상 대상</dt>
        <dd className="num">{preview.compensationTargets.toLocaleString('ko-KR')}명</dd>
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
          <p className="hint">예상 소요는 온세일 윈도우 동안 새 묶음을 미루는 것을 반영한 어림값입니다.</p>
        </div>
      ) : null}
    </>
  );
}
