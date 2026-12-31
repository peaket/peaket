'use client';
// SCR-026 분당 판매 카드(그래프·표). 기록이 없으면 왜 없는지 적는다.
import { Skeleton } from '@peaket/ds/Skeleton';
import type { MinutePoint, SalePhase, SaleRound } from '../model/live';
import { MinuteChart, MinuteTable } from './MinuteChart';
import { ToggleCard } from './ToggleCard';

export interface MinuteSalesCardProps {
  points: MinutePoint[];
  /** 그래프를 글로 읽은 것 */
  summary: string;
  round: SaleRound;
  /** 팔린 좌석이 있다. 그런데 분당 기록이 없으면 첫 판매가 있던 분이 끝나지 않았거나 서버가 지난 기록을 읽지 못한 것이다 */
  hasSold: boolean;
  isLoading: boolean;
}

export function MinuteSalesCard({ points, summary, round, hasSold, isLoading }: MinuteSalesCardProps) {
  const roundLabel = `${round.startsAtText} 회차`;
  /** 그릴 기록이 없을 때 두 보기의 자리에 대신 둘 것 */
  const placeholder = () => {
    if (isLoading) return <Skeleton className="h-[184px] md:h-[200px]" />;
    return points.length === 0 ? <NoSales phase={round.phase} openAtText={round.openAtText} hasSold={hasSold} /> : null;
  };
  return (
    <ToggleCard
      titleId="ch-h"
      title="분당 판매"
      sub={
        <>
          <span className="xl:hidden">{roundLabel} · </span>1분 단위 판매 매수 · 최근 180분까지
        </>
      }
      chart={placeholder() ?? <MinuteChart points={points} summary={summary} />}
      table={placeholder() ?? <MinuteTable points={points} roundLabel={roundLabel} />}
    />
  );
}

function NoSales({ phase, openAtText, hasSold }: { phase: SalePhase; openAtText: string; hasSold: boolean }) {
  const [title, detail] = noSalesText(phase, openAtText, hasSold);
  return (
    <div className="col center h-[184px] md:h-[200px]" style={{ gap: 6, textAlign: 'center' }}>
      <span className="t-sm muted">{title}</span>
      <span className="t-xs muted">{detail}</span>
    </div>
  );
}

function noSalesText(phase: SalePhase, openAtText: string, hasSold: boolean): [title: string, detail: string] {
  if (phase === 'ended') return ['판매가 끝났습니다', '확정 숫자는 공연 결과 리포트에서 봅니다'];
  if (phase === 'before') return ['아직 판매 기록이 없습니다', `오픈 ${openAtText}부터 1분마다 쌓입니다`];
  if (hasSold) return ['아직 보일 분당 판매가 없습니다', '1분마다 새로 셉니다. 지금까지 팔린 좌석은 위의 판매 좌석 수에 들어 있습니다'];
  return ['아직 판매 기록이 없습니다', '1분마다 쌓입니다'];
}
