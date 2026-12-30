// 어디서 얼마나 걸렀나(공연 사후분석 ①, d5 §7.2, ADR-0666, F-04-25): 단계 표, 걸러낸 수, 분 단위 흐름.
import { TimeSeriesChart } from '@peaket/ds/TimeSeriesChart';
import type { EventReportMinute, EventReportStageLine } from '@peaket/api-client/model';
import { countText, edgeMinutesOf, minuteChartOf, percentText, stageRowsOf, type StageRow } from '../../../model/report-sections';
import { Meter } from '../Meter';
import { NumberTable, SectionFrame } from './SectionFrame';

function Count({ row }: { row: StageRow }) {
  if (row.count !== null) return <>{countText(row.count)}</>;
  return (
    <span className="muted">
      아직 셀 수 없습니다 <span className="t-xs">({row.missingReason})</span>
    </span>
  );
}

const secondsText = (seconds: number | null): string => (seconds === null ? '—' : `${seconds.toLocaleString('ko-KR', { maximumFractionDigits: 1 })}초`);

function Stages({ rows }: { rows: readonly StageRow[] }) {
  return (
    <NumberTable
      caption="단계별로 남은 수"
      head={['단계', '남은 수', '앞 단계에 대한 비율', '떠난 수', '걸린 평균 시간']}
      rows={rows.map((row) => [
        row.label,
        <Count key="count" row={row} />,
        row.kept === null ? (
          '—'
        ) : (
          <span key="kept" className="col" style={{ gap: 4 }}>
            {percentText(row.kept)}
            <Meter label={`${row.label}: 앞 단계에서 남은 비율`} ratio={Math.min(row.kept, 1)} />
          </span>
        ),
        row.left === null ? '—' : countText(row.left),
        secondsText(row.averageSeconds),
      ])}
    />
  );
}

function Minutes({ minutes }: { minutes: readonly EventReportMinute[] }) {
  const chart = minuteChartOf(minutes);
  return (
    <>
      <TimeSeriesChart
        framed={false}
        title="분 단위 흐름"
        description="판매 시작을 0분으로 셉니다"
        labels={chart.labels}
        series={chart.series}
        labelHeader="판매 시작 기준"
        summary={chart.summary}
        state={chart.labels.length === 0 ? 'empty' : 'ready'}
        emptyText="앞뒤 60분에 기록이 없습니다"
      />
      {edgeMinutesOf(minutes).map((text) => (
        <p key={text} className="t-xs muted">
          {text}
        </p>
      ))}
      {chart.hasHidden ? <p className="t-xs muted">추가 검증이 1~4건인 분은 5 미만이라 그래프에서 비워 둡니다.</p> : null}
    </>
  );
}

export interface StageFlowProps {
  flow: readonly EventReportStageLine[];
  minutes: readonly EventReportMinute[];
}

export function StageFlow({ flow, minutes }: StageFlowProps) {
  const { stages, filtered } = stageRowsOf(flow);
  return (
    <SectionFrame id="rep-flow" title="어디서 얼마나 걸렀나" hint="들어온 사람은 여러 번 들어와도 한 번만 셉니다">
      <Stages rows={stages} />
      <h3 className="eyebrow">걸러낸 수</h3>
      <NumberTable caption="걸러낸 까닭과 수" head={['까닭', '수']} rows={filtered.map((row) => [row.label, <Count key="count" row={row} />])} />
      <Minutes minutes={minutes} />
    </SectionFrame>
  );
}
