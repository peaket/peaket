// SCR-071 ① 묶음 요약: 계정·구매 대 한도·점수 범주·공유 속성과 근거 신호.
import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CaseStatusBadge } from '@peaket/ds/CaseStatusBadge';
import { Skeleton } from '@peaket/ds/Skeleton';
import { linkKindsText, purchaseVsLimit, signalsText } from '@/entities/fraud-case';
import { caseClusterQuery } from '../model/case-queries';
import type { CaseDetail } from '../model/investigation-case';

export interface ClusterSummaryProps {
  detail: CaseDetail;
  isPhone: boolean;
}

export function ClusterSummary({ detail, isPhone }: ClusterSummaryProps) {
  const { data: cluster, isPending, isError, refetch } = useQuery({ ...caseClusterQuery(detail.clusterId), enabled: detail.clusterId !== '' });
  /** 묶음을 읽는 동안에는 뼈대를, 읽지 못했으면 모른다고 보인다 */
  const fromCluster = (value: ReactNode): ReactNode => {
    if (cluster) return value;
    return isPending ? <Skeleton width="70%" height={24} /> : '알 수 없음';
  };

  return (
    <section aria-label="묶음 요약" className="col" style={{ gap: 8 }}>
      <div className={isPhone ? 'fraud-stats is-phone' : 'fraud-stats'}>
        <Stat label="계정" value={`${detail.accountCount}개`} meta={`대상 표 ${detail.ticketCount}장`} />
        <Stat label="구매 대 한도" value={fromCluster(purchaseVsLimit(cluster?.purchaseCount ?? 0, cluster?.limitPerPerson ?? 0))} meta="묶음이 한 사람이면 한도를 넘게 산 셈" />
        <Stat label="점수 범주" value={fromCluster(cluster?.scoreBand ? <CaseStatusBadge variant="score" value={cluster.scoreBand} /> : '알 수 없음')} meta="점수 원값·가중치는 보이지 않습니다" />
        <Stat label="공유 속성 · 근거 신호" value={fromCluster(<span className="t-sm fw-b">{linkKindsText(cluster?.sharedAttributes ?? [])}</span>)} meta={cluster ? signalsText(cluster.signals ?? []) : ''} />
      </div>
      {isError && !cluster ? (
        <p className="t-xs muted" role="alert">
          묶음 요약을 불러오지 못했습니다. <button className="btn btn-text btn-sm" type="button" onClick={() => void refetch()}>다시 시도</button>
        </p>
      ) : null}
    </section>
  );
}

function Stat({ label, value, meta }: { label: string; value: ReactNode; meta: string }) {
  return (
    <div className="stat">
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}</span>
      {meta ? <span className="stat-meta">{meta}</span> : null}
    </div>
  );
}
