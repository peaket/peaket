// SCR-045 신고된 후기: 후기와 신고 내용을 보이고 조치를 보낸다.
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { reportedReviewQuery } from '../model/case-queries';
import { reviewModerationPlan, reviewPanelFor, type ProblemLike, type ReviewAction } from '../model/live';
import { type CaseDesk, ops } from '../model/use-case-desk';

const ACTION_LABEL: Record<ReviewAction, string> = { NO_ACTION: '조치 없음', TEMP_BLOCK: '임시조치', BLOCK: '노출 차단', RELEASE: '해제' };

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

export function ReportedReviewPanel({ reviewId, role, desk }: { reviewId: string; role: string; desk: CaseDesk }) {
  const { loadDetail, loadList } = desk;
  const { data: review, isLoadingError } = useQuery(reportedReviewQuery(reviewId));
  const [action, setAction] = useState<ReviewAction | null>(null);
  const [reason, setReason] = useState('');
  const [violation, setViolation] = useState('ABUSE');
  const [endsAt, setEndsAt] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const submit = async () => {
    if (!review || !action) return;
    const endOfDay = endsAt ? new Date(`${endsAt}T23:59:59+09:00`).toISOString() : undefined;
    const plan = reviewModerationPlan({ action, reason, ...(violation ? { violation } : {}), ...(endOfDay ? { endsAt: endOfDay } : {}) }, Date.now());
    if (!plan.ok) {
      setNotice(plan.message);
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const { createOpsReviewModeration } = await ops();
      await createOpsReviewModeration(review.review.reviewId, plan.body as never);
      setAction(null);
      setReason('');
      setNotice('후기를 조치했습니다');
      await loadDetail();
      await loadList();
    } catch (e) {
      setNotice(moderationProblem(e));
    } finally {
      setBusy(false);
    }
  };

  if (isLoadingError) return <p className="t-sm" role="alert">신고된 후기를 불러오지 못했습니다</p>;
  if (!review) return <p className="t-sm muted">후기 상세를 불러오는 중…</p>;
  const panel = reviewPanelFor(review, role);
  return (
    <section className="col" style={{ gap: 10 }} aria-labelledby="h-reviewed">
      <h3 className="t-sm fw-b" id="h-reviewed">신고된 후기</h3>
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
      <p className="t-sm" style={{ whiteSpace: 'pre-wrap' }}>{panel.body}</p>
      {panel.images.length > 0 ? (
        <ul className="row wrap" style={{ gap: 8 }} aria-label="후기 사진">
          {panel.images.map((img, i) => (
            <li key={i}>
              <img src={img.url} alt={img.alt} width={72} height={72} style={{ width: 72, height: 72, objectFit: 'cover', borderRadius: 8 }} />
            </li>
          ))}
        </ul>
      ) : <p className="t-xs muted">사진 없음</p>}
      <h4 className="t-xs fw-b">신고 사유</h4>
      {panel.reports.length > 0 ? (
        <ul className="col" style={{ gap: 4, paddingLeft: 16 }}>
          {panel.reports.map((r, i) => <li key={i} className="t-sm">{r.category} · {r.detail}</li>)}
        </ul>
      ) : <p className="t-xs muted">신고 내용 없음</p>}
      {panel.actions.length > 0 ? (
        <div className="row wrap" style={{ gap: 6 }} aria-label="후기 조치">
          {panel.actions.map((a) => <button key={a} className={a === 'RELEASE' ? 'btn btn-outline btn-sm' : 'btn btn-primary btn-sm'} type="button" onClick={() => setAction(a)}>{ACTION_LABEL[a]}</button>)}
        </div>
      ) : null}
      {action ? (
        <div className="col" style={{ gap: 6 }} role="group" aria-label="후기 조치 입력">
          {action === 'TEMP_BLOCK' || action === 'BLOCK' ? (
            <label className="field"><span className="field-label">위반 유형</span><select className="input" value={violation} onChange={(e) => setViolation(e.target.value)}><option value="ABUSE">욕설·비방</option><option value="SPAM">광고·도배</option><option value="RIGHTS">권리 침해</option><option value="ILLEGAL_FILMING">불법 촬영물</option></select></label>
          ) : null}
          {action === 'TEMP_BLOCK' ? <label className="field"><span className="field-label">끝나는 날</span><input className="input" type="date" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} /></label> : null}
          <label className="field"><span className="field-label">사유(필수, 2,000자까지)</span><textarea className="input" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
          {notice ? <p className="t-sm" role="alert">{notice}</p> : null}
          <div className="row" style={{ gap: 6 }}><button className="btn btn-primary btn-sm" type="button" disabled={busy} onClick={() => void submit()}>{busy ? '조치 중…' : '조치하기'}</button><button className="btn btn-ghost btn-sm" type="button" onClick={() => setAction(null)}>닫기</button></div>
        </div>
      ) : notice ? <p className="t-sm" role="alert">{notice}</p> : null}
    </section>
  );
}
