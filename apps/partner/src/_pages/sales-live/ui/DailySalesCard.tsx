'use client';
// 날짜별 판매표(SCR-026, ADR-0720 결정 3): 기간을 골라 날짜마다 판매와 취소의 수와 금액, 합계를 본다. 날짜는 한국 시각이다.
import { useState } from 'react';
import { Skeleton } from '@peaket/ds/Skeleton';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { PartnerDailySales, SalesPeriod } from '@/shared/api/partner-live';
import { dailySalesQuery } from '@/shared/api/queries/events';
import { kstDayText, kstStamp } from '@/shared/lib/kst';
import { asyncReadOf, ErrorCard } from '@/shared/ui/Async';

type Counts = PartnerDailySales['total'];

const won = (n: number): string => `₩${n.toLocaleString('ko-KR')}`;
const tickets = (n: number): string => `${n.toLocaleString('ko-KR')}매`;

export function DailySalesCard({ eventId }: { eventId: string }) {
  const [period, setPeriod] = useState<SalesPeriod>({});
  const isBackwards = period.from !== undefined && period.to !== undefined && period.from > period.to;
  const read = asyncReadOf(useQuery({ ...dailySalesQuery(eventId, period), enabled: !isBackwards, placeholderData: keepPreviousData }));

  return (
    <section className="card pad col" style={{ gap: 12 }} aria-labelledby="ds-h">
      <div className="row wrap between" style={{ gap: 12, alignItems: 'flex-end' }}>
        <h3 className="t-md fw-b" id="ds-h">
          날짜별 판매
        </h3>
        <PeriodFields period={period} isBackwards={isBackwards} onChange={setPeriod} />
      </div>
      {isBackwards ? (
        <p className="error-msg" id="ds-period-error" role="alert">
          마지막 날은 첫날과 같거나 뒤여야 합니다
        </p>
      ) : null}
      {!isBackwards && read.status === 'loading' ? <Skeleton height={160} /> : null}
      {!isBackwards && read.status === 'error' ? <ErrorCard title="날짜별 판매를 불러오지 못했습니다" error={read.error} onRetry={read.reload} fallback="잠시 뒤 다시 시도해 주세요." /> : null}
      {!isBackwards && read.status === 'ready' ? <SalesTable sales={read.data} /> : null}
    </section>
  );
}

interface PeriodFieldsProps {
  period: SalesPeriod;
  isBackwards: boolean;
  onChange: (period: SalesPeriod) => void;
}

function PeriodFields({ period, isBackwards, onChange }: PeriodFieldsProps) {
  const dateField = (key: keyof SalesPeriod, label: string) => (
    <div className="field" style={{ gap: 4 }}>
      <label className="label" htmlFor={`ds-${key}`}>
        {label}
      </label>
      <input
        className="input input-sm"
        id={`ds-${key}`}
        type="date"
        value={period[key] ?? ''}
        aria-invalid={isBackwards || undefined}
        aria-describedby={isBackwards ? 'ds-period-error' : undefined}
        onChange={(e) => {
          const { [key]: _replaced, ...rest } = period;
          onChange(e.target.value ? { ...rest, [key]: e.target.value } : rest);
        }}
      />
    </div>
  );
  return (
    <div className="row wrap" style={{ gap: 8, alignItems: 'flex-end' }}>
      {dateField('from', '첫날')}
      {dateField('to', '마지막 날')}
      <button className="btn btn-outline btn-sm" type="button" onClick={() => onChange({})}>
        전체 기간
      </button>
    </div>
  );
}

function SalesTable({ sales }: { sales: PartnerDailySales }) {
  const { total } = sales;
  if (sales.days.length === 0) return <p className="t-sm muted">이 기간에는 판매와 취소가 없습니다</p>;
  const hasInvitations = total.invitationIssuedCount > 0 || total.invitationEndedCount > 0;
  return (
    <>
      <div className="table-wrap table-scroll" role="region" aria-labelledby="ds-h" tabIndex={0}>
        <table className="table dense max-lg:min-w-[720px]" aria-labelledby="ds-h">
          <thead>
            <tr>
              <th scope="col">날짜</th>
              <th scope="col">판매</th>
              <th scope="col">판매 금액</th>
              <th scope="col">취소</th>
              <th scope="col">취소 금액</th>
              <th scope="col">취소를 뺀 판매</th>
              <th scope="col">취소를 뺀 금액</th>
            </tr>
          </thead>
          <tbody>
            {sales.days.map(({ date, ...counts }) => (
              <tr key={date}>
                <th scope="row">{kstDayText(`${date}T00:00:00+09:00`)}</th>
                <CountCells counts={counts} />
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">합계</th>
              <CountCells counts={total} />
            </tr>
          </tfoot>
        </table>
      </div>
      {hasInvitations ? (
        <p className="t-sm">
          초대권은 {total.invitationIssuedCount.toLocaleString('ko-KR')}장이 나가고 {total.invitationEndedCount.toLocaleString('ko-KR')}장을 거뒀습니다. 판매에는 들지 않습니다.
        </p>
      ) : null}
      <p className="t-xs muted">
        {kstStamp(sales.asOf)}에 셌습니다. 매표소 판매도 들어 있고, 판매와 취소가 없는 날은 뺐습니다. 금액은 표를 팔 때의 가격입니다. 취소 공제를 빼고 돌려준 금액은 정산서에서 봅니다.
      </p>
    </>
  );
}

function CountCells({ counts }: { counts: Counts }) {
  return (
    <>
      <td className="num">{tickets(counts.soldCount)}</td>
      <td className="num">{won(counts.soldAmount)}</td>
      <td className="num">{tickets(counts.canceledCount)}</td>
      <td className="num">{won(counts.canceledAmount)}</td>
      <td className="num">{tickets(counts.soldCount - counts.canceledCount)}</td>
      <td className="num">{won(counts.soldAmount - counts.canceledAmount)}</td>
    </>
  );
}
