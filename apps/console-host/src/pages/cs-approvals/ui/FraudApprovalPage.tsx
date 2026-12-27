// F-04-15 SCR-046 부정 예매 조치 승인 운영 연결(동결 로컬, LCH-310).
// 승인 상세의 fraudCaseSummary만 읽고, 서버 canApprove를 덮지 않는다. 여기는 읽기와 배치만 하고 승인·반려는 useFraudDecision이 보낸다.
// 정본: docs/design/d5-screen-blueprint.md §7.7 '부정 예매 조치', docs/features/forensic-replay.md §6.7.5.
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ReauthDialog } from '@/features/admin-reauth/ReauthDialog';
import { opsApiAvailable } from '@/shared/api';
import { approvalQuery, approvalsQuery } from '@/shared/api/approvals-query';
import { failureOf } from '@/shared/api/ops-read';
import { useOpsSession } from '@/shared/api/session-query';
import { FRAUD_APPROVAL_LIST_STATUSES, fraudApprovalProblem, mapFraudApprovalHeader, mapFraudSummary, type FraudSummary } from '../model/fraud-summary';
import { useFraudDecision } from '../model/use-fraud-decision';
import { FraudApprovalList } from './FraudApprovalList';
import { FraudCaseSummary } from './FraudCaseSummary';
import { FraudJudgement } from './FraudJudgement';
import { FraudRequest } from './FraudRequest';
import { FraudTargets } from './FraudTargets';

const FRAUD_APPROVALS = approvalsQuery({ status: FRAUD_APPROVAL_LIST_STATUSES, limit: 100 });

/** 처음 읽기에 실패한 것. 다시 읽기의 실패는 보던 화면을 지우지 않는다 */
const firstLoadError = (...reads: readonly { isLoadingError: boolean; error: unknown }[]): unknown => reads.find((r) => r.isLoadingError)?.error ?? null;

export function FraudApprovalPage({ approvalId }: { approvalId: string }) {
  const { result: session } = useOpsSession();
  const me = session?.kind === 'session' ? { accountId: session.session.adminAccountId, role: session.session.role, designations: session.session.designations } : null;
  const listRead = useQuery({ ...FRAUD_APPROVALS, enabled: opsApiAvailable() });
  // 상세를 읽을 때마다 요약 열람이 접속기록에 남는다. 승인 화면(ConnectedPage)이 막 읽은 것이 있으면 나눠 쓰고 다시 묻지 않는다(열람 1번 = 기록 1번)
  const detailRead = useQuery({ ...approvalQuery(approvalId), enabled: approvalId !== '' && opsApiAvailable(), refetchOnMount: false });
  const items = (listRead.data?.items ?? []) as unknown as Record<string, unknown>[];
  const detail = (detailRead.data ?? null) as unknown as Record<string, unknown> | null;
  const summary = useMemo<FraudSummary | null>(() => (detail ? mapFraudSummary((detail.fraudCaseSummary ?? {}) as Record<string, unknown>) : null), [detail]);
  const header = detail ? mapFraudApprovalHeader(detail, summary) : null;
  const decision = useFraudDecision({ approvalId, header, summary, isStale: detailRead.isRefetchError, me });
  const { message, summaryReload, reauthOpen, closeReauth, approve, retrySummary } = decision;

  const loadError = firstLoadError(listRead, detailRead);
  if (!opsApiAvailable()) return <p className="state">관제 API 주소가 설정되지 않았습니다.</p>;
  if (loadError && failureOf(loadError).status === 403) return <p className="state">권한 없음</p>;
  if (loadError) return <p className="state">{fraudApprovalProblem(loadError).message || '승인 업무를 불러오지 못했습니다.'}</p>;
  if (session === null || listRead.isLoading || detailRead.isLoading) return <p className="state">불러오는 중입니다</p>;

  /** 열람 기록이 없어 승인하지 못하는데 위 알림에 단추가 없거나, 다시 읽지 못했다 */
  const canReloadSummary = (header?.canApprove === true && header.summaryViewedAt === null && !summaryReload) || detailRead.isRefetchError;

  return (
    <main className="cs-approvals col" style={{ gap: 16 }}>
      <h1>승인 업무</h1>
      {message && summaryReload ? (
        <div className="banner banner-danger" role="alert">
          <div className="banner-body col" style={{ gap: 6, alignItems: 'flex-start' }}>
            <span>{message}</span>
            <button className="btn btn-outline btn-sm" type="button" onClick={() => void retrySummary()}>
              요약 다시 불러오기
            </button>
          </div>
        </div>
      ) : null}
      {message && !summaryReload ? (
        <p className="banner banner-warning" role="alert">
          {message}
        </p>
      ) : null}
      <FraudApprovalList items={items} />
      {approvalId && header ? (
        <section className="widget">
          <div className="widget-body col" style={{ gap: 16 }}>
            <FraudRequest header={header} summary={summary} />
            <FraudCaseSummary summary={summary} viewedAt={header.summaryViewedAt} canReload={canReloadSummary} onReload={() => void retrySummary()} />
            {summary ? <FraudTargets summary={summary} decision={decision} /> : null}
            <FraudJudgement fraudAction={header.fraudAction} summary={summary} decision={decision} />
          </div>
        </section>
      ) : null}
      <ReauthDialog
        open={reauthOpen}
        act="APPROVAL"
        title="승인 전에 다시 인증해 주세요"
        description="부정 예매 조치 승인은 되돌릴 수 없습니다. 비밀번호와 인증 앱 코드로 다시 인증하고, 이어서 뜨는 패스키 창에서 확인해 주세요."
        onClose={closeReauth}
        onDone={(token) => void approve(token)}
      />
    </main>
  );
}
