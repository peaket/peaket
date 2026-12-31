// SCR-047 ③ 미리보기: 판정을 저장하면 서버가 계산한 대상 주문·환급·배상과 결제사별 몫.
import { pgLabel, won } from '../model/labels';
import type { Preview } from '../model/live';

export function PreviewPanel({ preview, isPostponed }: { preview: Preview | null; isPostponed: boolean }) {
  return (
    <section className="widget" aria-labelledby="h-preview">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="h-preview">
          ③ 미리보기(아직 환불하지 않음)
        </h2>
      </div>
      <div className="widget-body" style={{ gap: 10 }}>
        {preview ? <PreviewBlock preview={preview} isPostponed={isPostponed} /> : <p className="t-sm muted">미리보기가 없습니다. 판정을 저장하면, 확정했을 때 몇 건에 얼마를 돌려주게 되는지 미리 계산합니다.</p>}
      </div>
    </section>
  );
}

/** 공연 당일 매표소에서 판 표. 위의 온라인 주문 값에 들어 있지 않다 */
function WalkupPreview({ walkup, isPostponed }: { walkup: NonNullable<Preview['walkup']>; isPostponed: boolean }) {
  const hasCompensation = !isPostponed && walkup.compensationMax > 0;
  return (
    <>
      <h3 className="t-sm fw-b">매표소에서 판 표(위 값에 더해집니다)</h3>
      <dl className="kv">
        <dt>판매</dt>
        <dd className="num">
          {walkup.sales.toLocaleString('ko-KR')}건 · {walkup.tickets.toLocaleString('ko-KR')}장
        </dd>
        <dt>{isPostponed ? '환급(모두 신청할 때)' : '환급'}</dt>
        <dd className="num">{won(walkup.refundTotal)}</dd>
        {hasCompensation ? (
          <>
            <dt>배상(최대)</dt>
            <dd className="num">{won(walkup.compensationMax)}</dd>
          </>
        ) : null}
      </dl>
      <p className="hint">
        {isPostponed ? '종이 표는 바뀐 날짜에 그대로 씁니다. 환불을 원하는 사람만 매표소나 CS에서 신청합니다.' : '산 카드로 저절로 돌려줍니다.'} 구매자 연락처가 없어 알릴 수 없습니다.
        {hasCompensation ? ' 배상은 산 사람이 종이 표와 카드 영수증으로 접수할 때 나갑니다.' : ''}
      </p>
    </>
  );
}

function PreviewBlock({ preview, isPostponed }: { preview: Preview; isPostponed: boolean }) {
  return (
    <>
      <p className="t-sm muted">확정하면 이만큼 환불합니다. 숫자가 예상과 다르면 확정하지 말고 판정을 다시 보세요.</p>
      <dl className="kv">
        <dt>대상 주문</dt>
        <dd className="num">{preview.targetOrders.toLocaleString('ko-KR')}건</dd>
        <dt>{isPostponed ? '환급 총액(모두 신청할 때)' : '환급 총액'}</dt>
        <dd className="num">{won(preview.refundTotal)}</dd>
        {/* 배상금은 회차 취소에만 있다(transfer-refund §6) */}
        {isPostponed ? null : (
          <>
            <dt>배상 대상</dt>
            <dd className="num">{preview.compensationTargets.toLocaleString('ko-KR')}건</dd>
            <dt>배상 총액</dt>
            <dd className="num">{won(preview.compensationTotal)}</dd>
          </>
        )}
      </dl>
      {preview.walkup ? <WalkupPreview walkup={preview.walkup} isPostponed={isPostponed} /> : null}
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
