'use client';
// [공연 결과]의 등급별 판매 속도와 지난 회차 겹쳐 보기(d5 §6.10, ADR-0667). 견줄 회차는 내 공연에서만 고른다.
import { useState } from 'react';
import { TimeSeriesChart } from '@peaket/ds/TimeSeriesChart';
import { useQuery } from '@tanstack/react-query';
import type { PartnerTierPace } from '@/shared/api/partner-live';
import { problemType } from '@/shared/api/problem';
import { salesPaceQuery } from '@/shared/api/queries/events';
import { kstDateTimeText } from '../../../model/report-live';
import { comparedPaceChartOf, tierPaceChartOf, tierSoldOutText } from '../../../model/event-result';
import { PastRoundPicker, type PastRound } from './PastRoundPicker';

export interface PaceSectionProps {
  eventId: string;
  productionId: string;
  tierPace: readonly PartnerTierPace[];
  soldOutAt?: string;
}

export function PaceSection({ eventId, productionId, tierPace, soldOutAt }: PaceSectionProps) {
  const [past, setPast] = useState<PastRound | null>(null);
  const pastPace = useQuery({ ...salesPaceQuery(past?.eventId ?? ''), enabled: past !== null });
  const isCompared = past !== null && pastPace.data !== undefined;
  const chart = isCompared ? comparedPaceChartOf(tierPace, pastPace.data.tierPace) : tierPaceChartOf(tierPace);
  const soldOut = kstDateTimeText(soldOutAt);
  return (
    <section className="card pad col" style={{ gap: 12 }} aria-labelledby="res-pace-h">
      <h3 className="t-md fw-b" id="res-pace-h">
        얼마나 빨리 팔렸나
      </h3>
      <p className="t-sm">{soldOut ? `${soldOut}에 매진되었습니다.` : '매진되지 않았습니다.'}</p>
      {tierPace.length > 0 ? <p className="t-sm">{tierPace.map(tierSoldOutText).join(' · ')}</p> : null}
      <PastRoundPicker eventId={eventId} productionId={productionId} chosen={past} onChoose={setPast} />
      {past && pastPace.isPending ? (
        <p className="t-sm muted" role="status">
          지난 회차를 불러오는 중입니다
        </p>
      ) : null}
      {past && pastPace.isError ? (
        <p className="t-sm" role="alert">
          {problemType(pastPace.error) === 'sales-report-not-ready' ? '그 회차는 아직 결과가 없습니다. 다른 회차를 골라 주세요.' : '지난 회차를 불러오지 못했습니다. 잠시 뒤 다시 골라 주세요.'}
        </p>
      ) : null}
      <TimeSeriesChart
        framed={false}
        title={isCompared ? `누적 판매율: 이 회차와 ${past.label}` : '등급별 누적 판매율'}
        labels={chart.labels}
        series={chart.series}
        unit="%"
        labelHeader="오픈 뒤"
        headingLevel={3}
        summary={`오픈 뒤 흐른 시간마다의 누적 판매율. ${chart.series.map((s) => `${s.label} ${s.data.at(-1) ?? 0}%`).join(', ')}`}
        state={chart.series.length === 0 ? 'empty' : 'ready'}
        emptyText="그릴 판매 기록이 없습니다"
      />
      {isCompared ? <p className="t-xs muted">공연장 크기와 등급이 다르면 그대로 견줄 수 없습니다.</p> : null}
    </section>
  );
}
