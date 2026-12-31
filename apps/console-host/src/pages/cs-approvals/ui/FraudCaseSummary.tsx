// SCR-046 승인자가 보는 사건 요약(읽기 전용, F-04-15, forensic-replay §6.7.5). 서버가 준 fraudCaseSummary만 보인다.
import { appealOutcomeLabel, kstText, reasonCategoryLabel, scoreBandLabel, sharedAttributeLabels, signalLabels, type FraudSummary } from '../model/fraud-summary';

const SUMMARY_VIEWED_NOTE = '이 열람 시각이 승인 기록에 함께 남습니다';
const SKELETON_WIDTHS = [80, 64, 72, 56];

export interface FraudCaseSummaryProps {
  summary: FraudSummary | null;
  /** 이 승인자가 요약을 처음 연 시각. 없으면 승인할 수 없다 */
  viewedAt: string | null;
  canReload: boolean;
  onReload: () => void;
}

export function FraudCaseSummary({ summary, viewedAt, canReload, onReload }: FraudCaseSummaryProps) {
  return (
    <section className="col" id="fa-sum" style={{ gap: 8 }} aria-labelledby="fa-sum-h" aria-busy={summary ? undefined : 'true'}>
      <h3 className="t-sm fw-b" id="fa-sum-h">사건 요약 · 읽기 전용</h3>
      {summary ? <SummaryCard summary={summary} viewedAt={viewedAt} canReload={canReload} onReload={onReload} /> : <SummarySkeleton />}
    </section>
  );
}

function SummaryCard({ summary, viewedAt, canReload, onReload }: FraudCaseSummaryProps & { summary: FraudSummary }) {
  return (
    <div className="card-flat pad col" style={{ gap: 10 }}>
      {summary.isFromRuleTrial ? <p className="banner banner-info" role="note">아직 채택하지 않은 규칙으로 찾은 묶음입니다. 규칙에 걸렸다는 것만으로는 조치 근거가 되지 않습니다</p> : null}
      <dl className="kv cs-approval-facts">
        <dt>사유 범주</dt>
        <dd><span className="badge badge-outline">{reasonCategoryLabel(summary.reasonCategory)}</span></dd>
        <dt>계정</dt>
        <dd>{summary.accountCount}</dd>
        <dt>대상 표</dt>
        <dd>{summary.ticketCount}</dd>
        <dt>구매 수 대 한도</dt>
        <dd>구매 {summary.purchaseCount} / 한도 {summary.limitPerPerson}</dd>
        <dt>점수대</dt>
        <dd>{scoreBandLabel(summary.scoreBand)}</dd>
        <dt>공유 속성</dt>
        <dd>{sharedAttributeLabels(summary.sharedAttributes)}</dd>
        <dt>근거 신호</dt>
        <dd>{signalLabels(summary.signals)}</dd>
        <dt>소명 결과</dt>
        <dd>
          {appealOutcomeLabel('REJECTED')} {summary.appealCounts.rejected} · {appealOutcomeLabel('EXPIRED')} {summary.appealCounts.expired}
          {' · '}{appealOutcomeLabel('ACCEPTED')} {summary.appealCounts.accepted} · {appealOutcomeLabel('SUBMITTED')} {summary.appealCounts.submitted}
          {' · '}{appealOutcomeLabel('PENDING')} {summary.appealCounts.pending}
          {summary.appealNoticeMissingCount > 0 ? <strong> · 소명 요청이 전달됐다는 기록이 없는 사람 {summary.appealNoticeMissingCount}명. 전달되거나 대상에서 빼기 전에는 승인할 수 없습니다</strong> : null}
        </dd>
        <dt>조사관 의견</dt>
        <dd>{summary.investigatorOpinion ?? '없음'}</dd>
        <dt>취소 마감</dt>
        <dd>{kstText(summary.cancelDeadlineAt)}</dd>
        <dt>기록 고정 판 해시</dt>
        <dd className="mono t-xs" title={summary.snapshotHash || undefined}>{summary.snapshotHash.length > 20 ? `${summary.snapshotHash.slice(0, 8)}…${summary.snapshotHash.slice(-8)}` : summary.snapshotHash || '—'}</dd>
      </dl>
      <p className="t-xs muted">계정 원문·IP·연락처·결제 수단 값과 연결 그래프는 승인 화면에 없습니다. 이 요약 열람도 접속기록에 남습니다.</p>
      <dl className="kv cs-approval-facts">
        <dt>요약을 처음 연 시각</dt>
        <dd>{viewedAt ? kstText(viewedAt) : '아직 없음'}</dd>
      </dl>
      {viewedAt ? <p className="t-xs muted">{SUMMARY_VIEWED_NOTE}</p> : null}
      {canReload ? (
        <button className="btn btn-outline btn-sm" type="button" onClick={onReload}>
          요약 다시 불러오기
        </button>
      ) : null}
    </div>
  );
}

function SummarySkeleton() {
  return (
    <div className="card-flat pad col" style={{ gap: 10 }} role="status">
      {SKELETON_WIDTHS.map((w) => (
        <span key={w} className="skel" style={{ height: 16, width: `${w}%` }} />
      ))}
      <span className="t-sm muted">사건 요약을 불러오는 중입니다. 요약을 받기 전에는 승인할 수 없습니다.</span>
    </div>
  );
}
