// SCR-067 검토 대상과 진행: 회차·진행률·기한·잠정 중간 결과(d5 §7.15).
import { formatKst, formatPercent, formatRate, formatRateRange, reviewKindHint, reviewKindLabel, type ReviewProgress } from '../model/review';

export function ReviewProgressPanel({ eventId, progress }: { eventId: string; progress: ReviewProgress }) {
  return (
    <section className="widget" aria-label="검토 대상과 진행" style={{ marginTop: 16 }}>
      <div className="widget-body" style={{ padding: 16, gap: 14 }}>
        <div className="grid-12" style={{ rowGap: 16, alignItems: 'end' }}>
          <div className="span-4 col" style={{ gap: 6 }}>
            <span className="eyebrow">회차</span>
            <span className="mono t-sm">{progress.eventId || eventId}</span>
            <span className="t-xs muted">{reviewKindLabel(progress.reviewKind)}</span>
          </div>
          <div className="span-4 col" style={{ gap: 6 }}>
            <div className="row between t-sm">
              <span className="fw-b" id="bot-review-progress">검토 진행</span>
              <span className="num"><strong>{progress.reviewedCount}</strong> / {progress.targetCount}건</span>
            </div>
            <div
              className="progress"
              role="progressbar"
              aria-labelledby="bot-review-progress"
              aria-valuemin={0}
              aria-valuemax={progress.targetCount}
              aria-valuenow={progress.reviewedCount}
              aria-valuetext={`표본 ${progress.targetCount}건 중 ${progress.reviewedCount}건 검토`}
            >
              <span style={{ width: formatPercent(progress.percent) }} />
            </div>
            <span className="t-xs muted">남은 표본 {progress.remaining}건 · 표본 크기 {progress.targetCount}건</span>
          </div>
          <div className="span-4 col" style={{ gap: 6 }}>
            <span className="eyebrow">기한</span>
            <span className="badge" style={{ alignSelf: 'flex-start' }}>
              <i className="ic ic-clock" aria-hidden="true" /> R2 마감 {formatKst(progress.r2DueAt)}
            </span>
            <span className="badge" style={{ alignSelf: 'flex-start' }}>
              <i className="ic ic-clock" aria-hidden="true" /> 행동 신호 삭제 {formatKst(progress.deadlineAt)}
            </span>
          </div>
        </div>
        <p className="t-xs muted">{reviewKindHint(progress.reviewKind)}</p>
        {progress.interim ? (
          <p className="t-sm">
            <span className="badge badge-outline">잠정</span> 놓친 봇 비율 추정 <strong className="num">{formatRate(progress.interim.missedBotRate)}</strong>
            <span className="muted num"> · 95% 구간 {formatRateRange(progress.interim.ci95Low, progress.interim.ci95High)}</span>
            <span className="t-xs muted"> (판단 불가는 분모에서 뺍니다)</span>
          </p>
        ) : null}
      </div>
    </section>
  );
}
