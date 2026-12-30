'use client';
// SCR-026 구역별 잔여석 카드(격자·표).
import { Skeleton } from '@peaket/ds/Skeleton';
import type { SalePhase, SectionRemaining } from '../model/live';
import { SectionGrid, SectionTable } from './SectionGrid';
import { ToggleCard } from './ToggleCard';

export interface SectionsCardProps {
  sections: SectionRemaining[];
  total: number | null;
  phase: SalePhase;
  isLoading: boolean;
}

export function SectionsCard({ sections, total, phase, isLoading }: SectionsCardProps) {
  /** 그릴 구역이 없을 때 두 보기의 자리에 대신 둘 것 */
  const placeholder = () => {
    if (isLoading) return <Skeleton height={190} />;
    return sections.length === 0 ? <NoSections phase={phase} /> : null;
  };
  return (
    <ToggleCard
      titleId="hm-h"
      title="구역별 잔여석"
      sub={
        <>
          구역 <span className="xl:hidden">{sections.length}곳 · </span>남은 비율에 따라 색이 달라집니다
        </>
      }
      chart={placeholder() ?? <SectionGrid sections={sections} total={total} />}
      table={placeholder() ?? <SectionTable sections={sections} />}
    />
  );
}

function NoSections({ phase }: { phase: SalePhase }) {
  return (
    <div className="col center h-[190px]" style={{ gap: 6, textAlign: 'center' }}>
      <span className="t-sm muted">구역별 잔여석 집계가 없습니다</span>
      <span className="t-xs muted">{phase === 'before' ? '오픈 뒤 첫 집계와 함께 보입니다' : '응답에 구역별 값이 없습니다'}</span>
    </div>
  );
}
