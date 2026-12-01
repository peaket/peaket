'use client';
// SCR-027 [판매 요약] 실제 API 판(openapi getPartnerEventReport, FR-068·POL-040, d5 §6.10).
// 회차를 고르면 R3 뒤 확정 집계(gold.partner_sales_gold)를 읽는다. R3 전 404는 '확정 전', 다른 파트너 회차 403은 잠금 카드,
// 그 밖의 실패는 다시 불러오기 카드다. 판매 5건 미만 칸은 서버가 합쳐 보낸 salesCurve의 merged로만 표시한다.
import { useEffect, useState } from 'react';
import { getPartnerEventReport } from '@/shared/api/partner-live';
import { EmptyCard, ErrorCard, LoadingCard, useAsync } from '@/shared/ui/Async';
import { summaryReportErrorKind, summaryView } from '../../model/report-live';
import { StateCard } from '../parts';

export interface LiveSummaryRound {
  eventId: string;
  label: string;
}

export function LiveSummaryPanel({ rounds }: { rounds: readonly LiveSummaryRound[] }) {
  const [selected, setSelected] = useState(rounds[0]?.eventId ?? '');
  useEffect(() => {
    if (!rounds.some((r) => r.eventId === selected)) setSelected(rounds[0]?.eventId ?? '');
  }, [rounds, selected]);
  const page = useAsync(`partner-sales-report:${selected}`, (signal) => (selected ? getPartnerEventReport(selected, signal) : Promise.resolve(null)));
  const roundLabel = rounds.find((r) => r.eventId === selected)?.label ?? '';

  if (rounds.length === 0) return <EmptyCard title="회차가 없습니다">판매 요약을 볼 회차가 아직 없습니다.</EmptyCard>;
  const kind = page.status === 'error' ? summaryReportErrorKind(page.error) : null;
  const view = page.status === 'ready' && page.data ? summaryView(page.data) : null;

  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div className="field md:w-[240px] lg:w-[280px]">
          <label className="label" htmlFor="sum-live-round">
            회차
          </label>
          <div className="input-group md:h-10 md:[&>select]:text-sm">
            <select id="sum-live-round" value={selected} onChange={(e) => setSelected(e.target.value)}>
              {rounds.map((r) => (
                <option key={r.eventId} value={r.eventId}>
                  {r.label}
                </option>
              ))}
            </select>
            <i className="ic ic-chevron-down" aria-hidden="true" />
          </div>
        </div>
        {view ? (
          <span className="badge badge-lg badge-success max-md:self-start">
            <i className="ic ic-check-circle" aria-hidden="true" />
            확정 집계
          </span>
        ) : null}
      </div>

      {page.status === 'loading' ? <LoadingCard label="판매 요약을 불러오는 중입니다" /> : null}
      {kind === 'not-ready' ? (
        <StateCard icon="ic-clock" title="확정 전입니다" titleClass="t-lg">
          <p className="t-sm muted md:max-w-[560px] lg:max-w-[600px]">
            판매 요약은 회차가 끝난 다음 영업일에 숫자를 확정한 뒤 올라옵니다. 판매량, 매진 시각, 등급별 판매·매출, 환불 집계와 PEAKET의 권고 문장(있을 때)을
            보여 드립니다.
          </p>
          <p className="t-xs muted md:max-w-[560px] lg:max-w-[600px]">판매 5건 [가정] 미만 칸은 옆 칸과 합쳐 보이고, 개인정보와 봇 정보, 다른 파트너와의 비교는 넣지 않습니다.</p>
        </StateCard>
      ) : null}
      {kind === 'forbidden' ? (
        <StateCard icon="ic-lock" title="이 회차를 볼 권한이 없습니다" titleClass="t-lg">
          <p className="t-sm muted">소속 파트너만 그 회차의 판매 요약을 볼 수 있습니다.</p>
        </StateCard>
      ) : null}
      {kind === 'error' ? <ErrorCard error={page.error} onRetry={page.reload} fallback="판매 요약을 불러오지 못했습니다" /> : null}

      {view ? (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" role="group" aria-label={`${roundLabel} 회차 판매 요약, 확정 집계`}>
            {view.stats.map((s) => (
              <div key={s.label} className="stat">
                <span className="stat-label">{s.label}</span>
                <span className="stat-value max-md:text-[20px] max-md:leading-[27px]">{s.value}</span>
                <span className="stat-meta">{s.meta}</span>
              </div>
            ))}
          </div>

          <div className="grid gap-4 lg:grid-cols-12 lg:gap-x-6" style={{ alignItems: 'start' }}>
            <section className="col max-lg:order-1 lg:col-span-7" style={{ gap: 10 }} aria-labelledby="sum-tier-h">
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

            <section className="card-flat pad col max-md:order-3 md:max-lg:order-4 lg:col-span-5" style={{ gap: 10 }} aria-labelledby="sum-rec-h">
              <div className="row" style={{ gap: 8 }}>
                <i className="ic ic-info ic-16" aria-hidden="true" style={{ color: 'var(--link)' }} />
                <h3 className="t-sm fw-b" id="sum-rec-h">
                  PEAKET의 권고
                </h3>
                <span className="badge badge-success">확정</span>
              </div>
              {view.recommendations.length > 0 ? (
                <ul className="col" style={{ gap: 6 }}>
                  {view.recommendations.map((r, i) => (
                    <li key={`${i}-${r.slice(0, 12)}`} className="t-sm">
                      {r}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="t-sm muted">이번 회차에 남길 권고 문장이 없습니다.</p>
              )}
            </section>

            <section className="card pad col max-lg:order-2 lg:col-span-12" style={{ gap: 10 }} aria-labelledby="sum-curve-h">
              <div className="col" style={{ gap: 2 }}>
                <h3 className="t-md fw-b" id="sum-curve-h">
                  구역·시간대별 판매
                </h3>
                <span className="t-xs muted">확정 집계 · 오픈 뒤 10분 칸. 판매 5건 [가정] 미만 칸은 구역 안에서 합쳐 보입니다.</span>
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
      ) : null}
    </div>
  );
}
