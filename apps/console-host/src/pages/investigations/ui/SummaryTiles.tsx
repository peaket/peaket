// SCR-070 ⑤ 회차 요약: 후보 묶음·사건·조치·소명 인정.
import { CASE_STATUS } from '@peaket/ds/CaseStatusBadge';
import type { InvestigationsOverview } from '../model/investigations';

export interface SummaryTilesProps {
  overview: InvestigationsOverview;
  isPhone: boolean;
}

function statusCounts(byStatus: Readonly<Record<string, number>>): string {
  const parts = Object.entries(CASE_STATUS).flatMap(([status, { label }]) => (byStatus[status] ? [`${label} ${byStatus[status]}`] : []));
  return parts.join(' · ') || '아직 사건이 없습니다';
}

export function SummaryTiles({ overview, isPhone }: SummaryTilesProps) {
  const { summary, latestRun } = overview;
  const ratio = summary.appealAcceptedRatio;
  return (
    <section className={isPhone ? 'fraud-stats is-phone' : 'fraud-stats'} aria-label="회차 요약">
      <Tile label="후보 묶음" value={latestRun?.clusterCount === null || !latestRun ? '—' : String(summary.clusterCount)} meta={latestRun ? `후보 계산 판 ${latestRun.generation}` : '후보 계산 전'} />
      <Tile label="사건" value={String(summary.caseCount)} meta={statusCounts(summary.byStatus)} />
      <Tile label="조치한 표" value={`${summary.actionedTicketCount}장`} meta={`지금 이용 제한 중인 계정 ${summary.restrictedAccountCount}개`} />
      <Tile label="소명 인정" value={ratio === null ? '—' : `${Math.round(ratio * 100)}%`} meta={ratio === null ? '판단한 소명이 아직 없습니다' : '소명을 판단한 계정 가운데 인정'} />
    </section>
  );
}

function Tile({ label, value, meta }: { label: string; value: string; meta: string }) {
  return (
    <div className="stat">
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}</span>
      <span className="stat-meta">{meta}</span>
    </div>
  );
}
