// SCR-027 공연 결과의 최종 결과(판매와 환불)(FR-068, POL-040): 요약 숫자, 등급별 판매, 구역·시간대별 판매.
// 판매 5건 미만 칸은 서버가 합쳐 보낸 salesCurve의 merged로만 표시한다.
import { EmptyCard } from '@/shared/ui/Async';
import type { SummaryView } from '../../model/report-live';

export function SummaryReport({ view, roundLabel }: { view: SummaryView; roundLabel: string }) {
  return (
    <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" role="group" aria-label={`${roundLabel} 회차 최종 결과`}>
        {view.stats.map((s) => (
          <div key={s.label} className="stat">
            <span className="stat-label">{s.label}</span>
            <span className="stat-value max-md:text-[20px] max-md:leading-[27px]">{s.value}</span>
            <span className="stat-meta">{s.meta}</span>
          </div>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-12 lg:gap-x-6" style={{ alignItems: 'start' }}>
        <section className="col max-lg:order-1 lg:col-span-12" style={{ gap: 10 }} aria-labelledby="sum-tier-h">
          <h3 className="t-md fw-b" id="sum-tier-h">
            등급별 판매
          </h3>
          {view.tiers.length === 0 ? (
            <EmptyCard title="등급별 판매가 없습니다" />
          ) : (
            <>
              <div className="table-wrap max-md:hidden">
                <table className="table dense">
                  <caption className="sr-only">{`${roundLabel} 회차 등급별 판매·환불·순 판매 매수와 매출(확정 집계)`}</caption>
                  <thead>
                    <tr>
                      <th scope="col">등급</th>
                      <th scope="col" className="r">
                        판매
                      </th>
                      <th scope="col" className="r">
                        환불
                      </th>
                      <th scope="col" className="r">
                        순 판매
                      </th>
                      <th scope="col" className="r">
                        매출
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {view.tiers.map((t) => (
                      <tr key={t.tier}>
                        <td className="fw-b">{t.tier}</td>
                        <td className="r">{t.sold}</td>
                        <td className="r">{t.refunded}</td>
                        <td className="r fw-b">{t.net}</td>
                        <td className="r">{t.amount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <ul className="card col md:hidden" aria-label={`${roundLabel} 회차 등급별 판매`}>
                {view.tiers.map((t, i) => (
                  <li
                    key={t.tier}
                    className="row between"
                    style={{ gap: 12, padding: '12px 16px', borderBottom: i < view.tiers.length - 1 ? '1px solid var(--border)' : undefined }}
                  >
                    <span className="t-md fw-b">{t.tier}</span>
                    <span className="col" style={{ gap: 2, alignItems: 'flex-end' }}>
                      <span className="t-sm fw-b num">순 판매 {t.net}</span>
                      <span className="t-xs muted num">
                        판매 {t.sold} · 환불 {t.refunded} · 매출 {t.amount}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>

        <section className="card pad col max-lg:order-2 lg:col-span-12" style={{ gap: 10 }} aria-labelledby="sum-curve-h">
          <div className="col" style={{ gap: 2 }}>
            <h3 className="t-md fw-b" id="sum-curve-h">
              구역·시간대별 판매
            </h3>
            <span className="t-xs muted">확정 집계 · 오픈 뒤 10분 칸. 판매 5건 미만 칸은 구역 안에서 합쳐 보입니다.</span>
          </div>
          {view.curve.length === 0 ? (
            <EmptyCard title="판매 곡선이 없습니다" />
          ) : (
            <div className="table-wrap table-scroll" role="region" aria-label="구역·시간대별 판매 표" tabIndex={0}>
              <table className="table dense">
                <caption className="sr-only">{`${roundLabel} 회차 구역·시간대별 판매 매수와 합친 칸 표시`}</caption>
                <thead>
                  <tr>
                    <th scope="col">구역</th>
                    <th scope="col">시간대</th>
                    <th scope="col" className="r">
                      판매
                    </th>
                    <th scope="col">합친 칸</th>
                  </tr>
                </thead>
                <tbody>
                  {view.curve.map((c) => (
                    <tr key={c.key}>
                      <td className="fw-b">{c.section}</td>
                      <td className="num">{c.time}</td>
                      <td className="r fw-b">{c.sold}</td>
                      <td>{c.merged ? <span className="badge badge-outline">합침</span> : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <p className="t-xs muted max-md:order-4 md:max-lg:order-3 lg:col-span-12">
          판매 5건 미만인 칸은 합쳐 보입니다. 개인정보와 봇 정보, 다른 파트너와의 비교는 넣지 않습니다.
        </p>
      </div>
    </>
  );
}
