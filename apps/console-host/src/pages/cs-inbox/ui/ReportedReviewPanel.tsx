// SCR-045 신고된 후기: 후기와 신고 내용을 보이고 조치를 보낸다. 후기는 CS 담당자만 읽을 수 있다(openapi getOpsReview).
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { OUTCOME_UNKNOWN_TEXT, isOutcomeUnknown } from '@/shared/api/write-outcome';
import { reportedReviewQuery } from '../model/case-queries';
import { REPORT_REASONS, reportReasonText } from '../model/case-text';
import { reviewModerationPlan, reviewPanelFor, tempBlockDays, tempBlockEndsAt, type ProblemLike, type ReviewAction, type ReviewPanel } from '../model/live';
import { type CaseDesk, ops } from '../model/use-case-desk';
import { ActionDialog } from './ActionDialog';
import { ReloadBanner } from './ReloadBanner';

const ACTION_LABEL: Record<ReviewAction, string> = { NO_ACTION: '조치 없음', TEMP_BLOCK: '임시조치', BLOCK: '노출 차단', RELEASE: '해제' };
const ACTION_EFFECT: Record<ReviewAction, string> = {
  NO_ACTION: '후기를 그대로 둡니다. 신고한 사람에게 결과를 알립니다.',
  TEMP_BLOCK: '고른 날까지 후기를 가리고, 글쓴이에게 조치한 사실과 위반 유형을 알립니다. 신고한 사람은 밝히지 않습니다.',
  BLOCK: '후기를 가리고, 글쓴이에게 조치한 사실과 위반 유형을 알립니다. 신고한 사람은 밝히지 않습니다.',
  RELEASE: '가린 후기를 다시 공개합니다.',
};

function moderationProblem(e: unknown): string {
  switch ((e as ProblemLike | null)?.status) {
    case 409:
      return '지금 상태에서는 이 조치를 할 수 없습니다';
    case 422:
      return '사유·위반 유형·기간을 확인해 주세요';
    case 403:
      return '이 조치를 할 권한이 없습니다';
    default:
      return '조치하지 못했습니다. 잠시 뒤 다시 시도해 주세요';
  }
}

interface ReportedReviewPanelProps {
  reviewId: string;
  role: string;
  /** 휴대폰은 보기만 한다. 해결한 건에서도 가린 후기를 해제할 수 있다 */
  isEditable: boolean;
  desk: CaseDesk;
}

export function ReportedReviewPanel(props: ReportedReviewPanelProps) {
  if (props.role !== 'cs_agent' && props.role !== 'cs_lead') {
    return (
      <p className="t-sm muted" role="note">
        신고된 후기의 내용은 CS 담당자가 봅니다.
      </p>
    );
  }
  return <ReviewContent {...props} />;
}

type ReviewContentProps = ReportedReviewPanelProps;

function ReviewContent({ reviewId, role, isEditable, desk }: ReviewContentProps) {
  const { data: review, isLoadingError, refetch } = useQuery(reportedReviewQuery(reviewId));
  const [action, setAction] = useState<ReviewAction | null>(null);

  if (isLoadingError) return <ReloadBanner text="신고된 후기를 불러오지 못했습니다." onReload={() => void refetch()} />;
  if (!review) return <p className="t-sm muted">후기 상세를 불러오는 중…</p>;
  const panel = reviewPanelFor(review, role);
  return (
    <section className="col" style={{ gap: 10 }} aria-labelledby="h-reviewed">
      <h3 className="t-sm fw-b" id="h-reviewed">
        신고된 후기
      </h3>
      <div className="row wrap" style={{ gap: 8 }}>
        <strong className="t-sm">{panel.authorDisplay}</strong>
        <span className="badge badge-outline">{panel.statusLabel}</span>
        {panel.rating !== null ? <span className="t-xs muted">별점 {panel.rating}점</span> : null}
      </div>
      {panel.noticeText ? <p className="t-sm muted">{panel.noticeText}</p> : null}
      {review.review.eventId ? (
        <Link className="link-more t-sm" to={`/production-images?q=${encodeURIComponent(review.review.eventId)}`}>
          이 공연의 그림 보기
        </Link>
      ) : null}
      <p className="t-sm" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
        {panel.body}
      </p>
      {panel.images.length > 0 ? (
        <ul className="row wrap" style={{ gap: 8, listStyle: 'none', margin: 0, padding: 0 }} aria-label="후기 사진">
          {panel.images.map((img, i) => (
            <li key={i}>
              <img src={img.url} alt={img.alt} width={72} height={72} style={{ width: 72, height: 72, objectFit: 'cover', borderRadius: 8 }} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="t-xs muted">사진 없음</p>
      )}
      <h4 className="t-xs fw-b">신고 사유 {panel.reports.length}건</h4>
      {panel.reports.length > 0 ? (
        <ul className="col" style={{ gap: 4, paddingLeft: 16 }}>
          {panel.reports.map((r, i) => (
            <li key={i} className="t-sm" style={{ overflowWrap: 'anywhere' }}>
              {reportReasonText(r.category)}
              {r.detail ? ` · ${r.detail}` : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="t-xs muted">신고 내용 없음</p>
      )}
      {isEditable && panel.actions.length > 0 ? (
        <div className="row wrap" style={{ gap: 6, justifyContent: 'flex-end' }} role="group" aria-label="후기 조치">
          {panel.actions.map((a) => (
            <button key={a} className="btn btn-outline btn-sm" type="button" onClick={() => setAction(a)}>
              {ACTION_LABEL[a]}
            </button>
          ))}
        </div>
      ) : null}
      {action ? <ModerationDialog action={action} panel={panel} desk={desk} onClose={() => setAction(null)} /> : null}
    </section>
  );
}

function ModerationDialog({ action, panel, desk, onClose }: { action: ReviewAction; panel: ReviewPanel; desk: CaseDesk; onClose(): void }) {
  const { setNotice, loadDetail, loadList } = desk;
  const [reason, setReason] = useState('');
  // 처음 신고된 이유를 골라 둔다. 판단이 다르면 바꾼다
  const [violation, setViolation] = useState(() => panel.reports.find((r) => r.category in REPORT_REASONS)?.category ?? 'ABUSE');
  const [endDay, setEndDay] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const needsViolation = action === 'TEMP_BLOCK' || action === 'BLOCK';
  const days = tempBlockDays(Date.now());

  const submit = async () => {
    const now = Date.now();
    const endsAt = tempBlockEndsAt(endDay, now);
    const plan = reviewModerationPlan({ action, reason, violation, ...(endsAt ? { endsAt } : {}) }, now);
    setError(plan.ok ? null : plan.message);
    if (!plan.ok) return;
    setBusy(true);
    setNotice(null);
    try {
      const { createOpsReviewModeration } = await ops();
      await createOpsReviewModeration(panel.reviewId, plan.body as never);
      onClose();
      await loadDetail();
      setNotice({ tone: 'ok', text: '후기를 조치했습니다' });
      await loadList();
    } catch (e) {
      const isUnheard = isOutcomeUnknown(e);
      setBusy(false);
      setError(isUnheard ? OUTCOME_UNKNOWN_TEXT : moderationProblem(e));
      if (isUnheard) await loadDetail();
    }
  };

  return (
    <ActionDialog name="moderation" title={`후기 ${ACTION_LABEL[action]}`} description={ACTION_EFFECT[action]} submitLabel="조치하기" busyLabel="조치 중…" busy={busy} error={error} onSubmit={() => void submit()} onClose={onClose}>
      {needsViolation ? (
        <label className="field">
          <span className="label">위반 유형</span>
          <select className="input" value={violation} onChange={(e) => setViolation(e.target.value)}>
            {Object.entries(REPORT_REASONS).map(([code, label]) => (
              <option key={code} value={code}>
                {label}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {action === 'TEMP_BLOCK' ? (
        <label className="field">
          <span className="label">끝나는 날(오늘부터 30일까지)</span>
          <input className="input" type="date" min={days.min} max={days.max} value={endDay} onChange={(e) => setEndDay(e.target.value)} />
        </label>
      ) : null}
      <label className="field">
        <span className="label">사유(필수, 2,000자까지)</span>
        <textarea className="textarea" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
    </ActionDialog>
  );
}
