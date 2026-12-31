// SCR-071 사건 하나의 작업대: 읽기와 배치(d5 §7.19). 적는 글과 쓰기는 구역마다 따로 갖는다.
// 그래프·소명 글·증거 묶음을 읽지 못해도 그 구역에만 알리고 나머지는 그대로 쓴다.
import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Skeleton } from '@peaket/ds/Skeleton';
import { Toaster } from '@peaket/ds/Toast';
import { useNowIso } from '@/entities/fraud-case';
import { InvestigatorDenied } from '@/features/screen-access';
import { failureOf } from '@/shared/api/ops-read';
import { useLayout } from '@/shared/lib/layout';
import { fraudCaseAppealsQuery, fraudCaseQuery } from '../model/case-queries';
import { workbenchProblem, type CaseDetail } from '../model/investigation-case';
import { useCaseDesk, type CaseDesk } from '../model/use-case-desk';
import { patchCaseOf } from '../model/use-case-patch';
import { ActionSection } from './ActionSection';
import { AppealRequestSection } from './AppealRequestSection';
import { CaseGraphSection } from './CaseGraphSection';
import { CaseHeader } from './CaseHeader';
import { CaseLog } from './CaseLog';
import { ClusterSummary } from './ClusterSummary';
import { EvidenceBundleSection } from './EvidenceBundleSection';
import { EvidenceSection } from './EvidenceSection';
import { JudgementSection } from './JudgementSection';
import { OutcomeSection } from './OutcomeSection';
import { StepTimesSection } from './StepTimesSection';

export interface CaseWorkspaceProps {
  caseId: string;
}

export function CaseWorkspace({ caseId }: CaseWorkspaceProps) {
  const read = useQuery(fraudCaseQuery(caseId));
  const desk = useCaseDesk(caseId, read.data?.eventId);

  if (read.isLoadingError) {
    const { status } = failureOf(read.error);
    if (status === 403) return <InvestigatorDenied />;
    return (
      <section className="widget">
        <div className="state" role="alert">
          <h1 className="t-lg">{status === 404 ? '사건을 찾을 수 없습니다' : '사건을 불러오지 못했습니다'}</h1>
          <p className="t-md muted">{status === 404 ? '주소가 맞는지 확인해 주세요.' : workbenchProblem(read.error)}</p>
          <div className="row wrap" style={{ gap: 8, justifyContent: 'center' }}>
            {status === 404 ? null : <button className="btn btn-secondary" type="button" onClick={() => void read.refetch()}>다시 시도</button>}
          </div>
        </div>
      </section>
    );
  }
  if (!read.data) return <WorkspaceSkeleton />;
  return (
    <>
      {read.isRefetchError ? (
        <div className="banner banner-warning" role="alert" style={{ marginBottom: 12 }}>
          <div className="banner-body">사건을 다시 읽지 못해 앞서 받은 값을 보이고 있습니다.</div>
          <button className="btn btn-outline btn-sm" type="button" onClick={() => void read.refetch()}>다시 시도</button>
        </div>
      ) : null}
      <CaseSections detail={read.data} desk={desk} />
      <Toaster />
    </>
  );
}

function WorkspaceSkeleton() {
  return (
    <div className="col" style={{ gap: 16 }} aria-busy="true">
      <span className="sr-only" role="status">불러오는 중입니다</span>
      <Skeleton width={260} height={28} />
      <Skeleton height={88} />
      <Skeleton height={320} />
    </div>
  );
}

function CaseSections({ detail, desk }: { detail: CaseDetail; desk: CaseDesk }) {
  const layout = useLayout();
  const now = useNowIso();
  const appeals = useQuery(fraudCaseAppealsQuery(detail.caseId));
  const isPhone = layout === 'phone';
  const patch = patchCaseOf(desk, detail.version);

  const summary = <ClusterSummary detail={detail} isPhone={isPhone} />;
  const graph = <CaseGraphSection detail={detail} desk={desk} isPhone={isPhone} patch={patch} />;
  const stepTimes = <StepTimesSection detail={detail} isPhone={isPhone} />;
  const evidence = <EvidenceSection detail={detail} isBusy={desk.isBusy} isPhone={isPhone} patch={patch} />;
  const log = <CaseLog detail={detail} />;
  const bundles = <EvidenceBundleSection detail={detail} desk={desk} isPhone={isPhone} />;
  // 정상 종료와 되돌림으로 끝난 사건에는 소명·조치 자리가 없다(d5 §7.19)
  const decision =
    detail.status === 'CLEARED' || detail.status === 'REVERSED' ? (
      <OutcomeSection detail={detail} />
    ) : (
      <>
        <AppealRequestSection detail={detail} desk={desk} now={now} isPhone={isPhone} />
        <JudgementSection detail={detail} appeals={appeals} isBusy={desk.isBusy} isPhone={isPhone} patch={patch} />
        <ActionSection detail={detail} desk={desk} now={now} isPhone={isPhone} patch={patch} />
      </>
    );

  return (
    <div className="col" style={{ gap: 16 }}>
      <CaseHeader detail={detail} desk={desk} now={now} isPhone={isPhone} />
      {layout === 'desktop' ? (
        <div className="grid-12" style={{ alignItems: 'start' }}>
          <Column span={8}>{summary}{graph}{stepTimes}{evidence}{log}</Column>
          <Column span={4}>{decision}{bundles}</Column>
        </div>
      ) : (
        // 태블릿·휴대폰은 한 단이고, 판단에 쓰는 차례로 놓는다(d5 §7.19)
        <>{summary}{graph}{stepTimes}{decision}{evidence}{bundles}{log}</>
      )}
    </div>
  );
}

function Column({ span, children }: { span: 4 | 8; children: ReactNode }) {
  return <div className={`span-${span} col`} style={{ gap: 16, minWidth: 0 }}>{children}</div>;
}
