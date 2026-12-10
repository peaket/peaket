// SCR-027 [부정 예매 조치] 집계 본문(보드 없음, d5 §6.10 그림과 forensic-replay.md §6.7.7). 목업 판과 실제 API 판이 함께 쓴다.
// 타일 다섯 · 사유 범주별 표 · 소명 인정 비율. 가린 칸(suppressed)은 '가림', 응답에 없는 범주는 '그 밖에 합침'이다.
import { APPEAL_RATIO_HIDDEN, FRAUD_REPORT_FOOTNOTE, FRAUD_TILES, asOfText, countText, ratioText, reasonRows, type PromoterFraudReport } from '../model/fraud-report';

export function FraudReportBody({ report, round }: { report: PromoterFraudReport; round: string }) {
  return (
    <>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-5" role="group" aria-label={`${round} 회차 부정 예매 조치 집계`}>
        {FRAUD_TILES.map((t) => (
          <div key={t.key} className="stat">
            <span className="stat-label">{t.label}</span>
            <span className="stat-value max-md:text-[20px] max-md:leading-[27px]">{countText(report[t.key], t.unit)}</span>
          </div>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-12 lg:gap-x-6" style={{ alignItems: 'start' }}>
        <section className="col lg:col-span-7" style={{ gap: 10 }} aria-labelledby="fr-reason-h">
          <h3 className="t-md fw-b" id="fr-reason-h">
            사유 범주별 끝난 사건
          </h3>
          <div className="table-wrap">
            <table className="table dense">
              <caption className="sr-only">{`${round} 회차 사유 범주별 끝난 사건 수. 5건 미만 칸은 그 밖으로 합치거나 가렸다`}</caption>
              <thead>
                <tr>
                  <th scope="col">사유 범주</th>
                  <th scope="col" className="r">
                    끝난 사건
                  </th>
                </tr>
              </thead>
              <tbody>
                {reasonRows(report).map((r) => (
                  <tr key={r.category}>
                    <td>{r.label}</td>
                    <td className={r.text === '가림' || r.text === '그 밖에 합침' ? 'r muted' : 'r fw-b'}>{r.text}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="card-flat pad col lg:col-span-5" style={{ gap: 6 }} aria-labelledby="fr-ratio-h">
          <h3 className="t-sm fw-b" id="fr-ratio-h">
            소명 인정 비율
          </h3>
          {report.appealAcceptedRatio === null ? (
            <p className="t-sm muted">{APPEAL_RATIO_HIDDEN}</p>
          ) : (
            <>
              <span className="stat-value">{ratioText(report.appealAcceptedRatio)}</span>
              <p className="t-xs muted">소명 판단을 받은 계정 가운데 소명이 인정된 비율입니다</p>
            </>
          )}
        </section>

        <p className="t-xs muted lg:col-span-12">{FRAUD_REPORT_FOOTNOTE}</p>
      </div>
    </>
  );
}

/** 집계 배지(집계 시각, 하루 한 번). 실제 API 판과 목업 판이 같은 글을 쓴다 */
export function FraudAsOfBadge({ asOf }: { asOf: string }) {
  return (
    <span className="badge badge-lg max-md:self-start">
      <i className="ic ic-clock" aria-hidden="true" />
      집계 {asOfText(asOf)}
    </span>
  );
}
