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
  isLoading: boolean;
}

export function MinuteSalesCard({ points, summary, round, isLoading }: MinuteSalesCardProps) {
  const roundLabel = `${round.startsAtText} 회차`;
  /** 그릴 기록이 없을 때 두 보기의 자리에 대신 둘 것 */
  const placeholder = () => {
    if (isLoading) return <Skeleton className="h-[184px] md:h-[200px]" />;
    return points.length === 0 ? <NoSales phase={round.phase} openAtText={round.openAtText} /> : null;
  };
  return (
    <ToggleCard
      titleId="ch-h"
      title="분당 판매"
      sub={
        <>
          <span className="xl:hidden">{roundLabel} · </span>오픈부터 1분 단위 판매 매수 · 최근 180분까지
        </>
      }
      chart={placeholder() ?? <MinuteChart points={points} summary={summary} />}
      table={placeholder() ?? <MinuteTable points={points} roundLabel={roundLabel} />}
    />
  );
}

function NoSales({ phase, openAtText }: { phase: SalePhase; openAtText: string }) {
  const ended = phase === 'ended';
  const startText = phase === 'before' ? `오픈 ${openAtText}부터 1분마다 쌓입니다` : '1분마다 쌓입니다';
  return (
    <div className="col center h-[184px] md:h-[200px]" style={{ gap: 6, textAlign: 'center' }}>
      <span className="t-sm muted">{ended ? '판매가 끝났습니다' : '아직 판매 기록이 없습니다'}</span>
      <span className="t-xs muted">{ended ? '확정 숫자는 공연 결과 리포트에서 봅니다' : startText}</span>
    </div>
  );
}
