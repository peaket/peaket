// SCR-070 회차 머리: 기록 고정·후보 찾기 실행·요약 수, 후보 찾기 [다시 돌리기].
import { canRerun, candidateRetryText, type InvestigationsOverview } from '../model/investigations';
import { investigations, type InvestigationDesk } from '../model/use-investigation-desk';

export interface OverviewSectionProps {
  overview: InvestigationsOverview;
  eventId: string;
  desk: InvestigationDesk;
}

const ratioText = (ratio: number | null) => (ratio === null ? '-' : `${Math.round(ratio * 100)}%`);

export function OverviewSection({ overview, eventId, desk }: OverviewSectionProps) {
  const { snapshot, latestRun, summary } = overview;

  const rerun = async () => {
    if (desk.busy) return;
    desk.setBusy(true);
    const { createOpsEventFraudClusterRun } = await investigations();
    try {
      await desk.sendOnce(['cluster-run', eventId], (key) => createOpsEventFraudClusterRun(eventId, { headers: { 'idempotency-key': key } } as never));
      await desk.load();
    } catch (e) {
      await desk.tellWriteProblem(e);
    } finally {
      desk.setBusy(false);
    }
  };

  return (
    <section className="widget">
      <div className="widget-body col" style={{ gap: 8 }}>
        <div className="row wrap" style={{ gap: 12 }}>
          <span>기록 고정 {snapshot ? `판 ${snapshot.version}` : '전'}{snapshot?.late ? ' · 늦은 적재' : ''}</span>
          <span>실행 {latestRun?.status ?? '없음'}{latestRun?.autoRetriesLeft ? ` · ${candidateRetryText(latestRun.autoRetriesLeft)}` : ''}</span>
          {canRerun(overview) ? <button className="btn btn-secondary btn-sm" type="button" disabled={desk.busy} onClick={() => void rerun()}>다시 돌리기</button> : null}
        </div>
        <div className="row wrap" style={{ gap: 12 }}>
          <span className="card-flat pad">후보 묶음 <strong>{summary.clusterCount}</strong></span>
          <span className="card-flat pad">사건 <strong>{summary.caseCount}</strong></span>
          <span className="card-flat pad">조치 표 <strong>{summary.actionedTicketCount}</strong></span>
          <span className="card-flat pad">제한 계정 <strong>{summary.restrictedAccountCount}</strong></span>
          <span className="card-flat pad">소명 인정 <strong>{ratioText(summary.appealAcceptedRatio)}</strong></span>
        </div>
        <p className="t-sm muted">
          상태별 {Object.entries(summary.byStatus).map(([k, v]) => `${k} ${v}`).join(' · ') || '없음'} · 취소 마감 {overview.cancelDeadlineAt ?? '-'} · 원천 보존 끝 {overview.sourceExpiresAt ?? '-'}
        </p>
      </div>
    </section>
  );
}
