// F-04-15 SCR-046 부정 예매 조치 승인(LCH-310). 승인 상세의 fraudCaseSummary만 읽고, 서버 canApprove를 덮지 않는다.
// 정본: docs/design/d5-screen-blueprint.md §7.7 '부정 예매 조치', docs/features/forensic-replay.md §6.7.5.
import { useMemo } from 'react';
import { ReauthDialog } from '@/features/admin-reauth/ReauthDialog';
import { mapFraudApprovalHeader, mapFraudSummary, type FraudSummary } from '../model/fraud-summary';
import type { Actor } from '../model/live';
import { useFraudDecision } from '../model/use-fraud-decision';
import { FraudCaseSummary } from './FraudCaseSummary';
import { FraudJudgement } from './FraudJudgement';
import { FraudRequest } from './FraudRequest';
import { FraudTargets } from './FraudTargets';

export interface FraudApprovalProps {
  approvalId: string;
  /** 승인 업무 상세의 답(GET /v1/ops/approval-requests/{approvalId}) */
  detail: Record<string, unknown>;
  /** 다시 읽지 못해 앞서 받은 값이다 */
  isStale: boolean;
  actor: Actor | null;
}

export function FraudApproval({ approvalId, detail, isStale, actor }: FraudApprovalProps) {
  const summary = useMemo<FraudSummary | null>(() => mapFraudSummary((detail.fraudCaseSummary ?? {}) as Record<string, unknown>), [detail]);
  const header = mapFraudApprovalHeader(detail, summary);
  const decision = useFraudDecision({ approvalId, header, summary, isStale, me: actor && { ...actor, designations: actor.designations ?? [] } });
  const { message, summaryReload, reauthOpen, closeReauth, approve, retrySummary } = decision;

  /** 열람 기록이 없어 승인하지 못하는데 아래 알림에 단추가 없거나, 다시 읽지 못했다 */
  const canReloadSummary = (header.canApprove && header.summaryViewedAt === null && !summaryReload) || isStale;

  return (
    <>
      <FraudRequest header={header} summary={summary} canOpenCase={actor?.designations?.includes('FRAUD_INVESTIGATOR') === true} />
      <FraudCaseSummary summary={summary} viewedAt={header.summaryViewedAt} canReload={canReloadSummary} onReload={() => void retrySummary()} />
      {summary ? <FraudTargets summary={summary} decision={decision} /> : null}
      <FraudJudgement header={header} summary={summary} decision={decision} />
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
      <ReauthDialog
        open={reauthOpen}
        act="APPROVAL"
        title="승인 전에 다시 인증해 주세요"
        description="부정 예매 조치 승인은 되돌릴 수 없습니다. 비밀번호와 인증 앱 코드로 다시 인증하고, 이어서 뜨는 패스키 창에서 확인해 주세요."
        onClose={closeReauth}
        onDone={(token) => void approve(token)}
      />
    </>
  );
}
