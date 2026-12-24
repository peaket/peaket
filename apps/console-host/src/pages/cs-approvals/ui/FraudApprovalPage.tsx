// F-04-15 SCR-046 부정 예매 조치 승인 운영 연결(동결 로컬, LCH-310).
// 승인 상세의 fraudCaseSummary만 읽고, 서버 canApprove를 덮지 않는다.
// 정본: docs/design/d5-screen-blueprint.md §7.7 '부정 예매 조치', docs/features/forensic-replay.md §6.7.5.
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { ApiError } from '@peaket/api-client';
import { ReauthDialog } from '@/features/admin-reauth/ReauthDialog';
import { ensureConsoleApi } from '@/shared/api';
import {
  appealOutcomeLabel,
  approvalReasonError,
  approvalStartIssue,
  approvalStatusLabel,
  approveBlockReason,
  EXCLUDED_ALL_REASON,
  exclusionIssues,
  FRAUD_APPROVAL_LIST_STATUSES,
  fraudActionLabel,
  fraudApproveButtonText,
  fraudApprovalBody,
  fraudApprovalListNote,
  fraudApprovalProblem,
  fraudResultGuidance,
  kstText,
  mapFraudApprovalHeader,
  mapFraudSummary,
  reasonCategoryLabel,
  requesterText,
  scoreBandLabel,
  sharedAttributeLabels,
  signalLabels,
  summaryTargets,
  type FraudSummary,
} from '../model/fraud-summary';

const SUMMARY_NOT_VIEWED = 'fraud-summary-not-viewed';
const REASON_HINT = '요청자의 사유를 옮기지 말고, 요약을 보고 내가 판단한 이유를 적어 주세요';
const SUMMARY_VIEWED_NOTE = '이 열람 시각이 승인 기록에 함께 남습니다';

export function FraudApprovalPage({ approvalId }: { approvalId: string }) {
  const [items, setItems] = useState<Record<string, unknown>[]>([]);
  const [detail, setDetail] = useState<Record<string, unknown> | null>(null);
  const [summary, setSummary] = useState<FraudSummary | null>(null);
  const [screen, setScreen] = useState<'loading' | 'ready' | 'forbidden' | 'config' | 'error'>('loading');
  const [message, setMessage] = useState('');
  const [summaryReload, setSummaryReload] = useState(false);
  const [reason, setReason] = useState('');
  const [excluded, setExcluded] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [reauthOpen, setReauthOpen] = useState(false);
  const [me, setMe] = useState<{ accountId: string; role: string; designations: string[] } | null>(null);

  const load = useCallback(async () => {
    if (!ensureConsoleApi()) {
      setScreen('config');
      return;
    }
    setScreen((s) => (s === 'ready' ? s : 'loading'));
    try {
      const [{ listOpsApprovalRequests, getOpsApprovalRequest, getMyOpsAuthSession }] = await Promise.all([import('@peaket/api-client/endpoints/ops')]);
      const session = (await getMyOpsAuthSession()).data as unknown as { adminAccountId?: string; role?: string; designations?: string[] };
      setMe({
        accountId: typeof session.adminAccountId === 'string' ? session.adminAccountId : '',
        role: typeof session.role === 'string' ? session.role : '',
        designations: Array.isArray(session.designations) ? session.designations.map(String) : [],
      });
      const list = await listOpsApprovalRequests({ status: FRAUD_APPROVAL_LIST_STATUSES, limit: 100 });
      setItems(list.data.items as unknown as Record<string, unknown>[]);
      if (approvalId) {
        const d = await getOpsApprovalRequest(approvalId);
        const raw = d.data as unknown as Record<string, unknown>;
        setDetail(raw);
        setSummary(mapFraudSummary((raw.fraudCaseSummary ?? {}) as Record<string, unknown>));
      }
      setScreen('ready');
    } catch (e) {
      if (e instanceof ApiError && e.status === 403) setScreen('forbidden');
      else {
        setMessage(fraudApprovalProblem(e).message);
        setScreen('error');
      }
    }
  }, [approvalId]);

  useEffect(() => {
    void load();
  }, [load]);

  const header = detail ? mapFraudApprovalHeader(detail, summary) : null;
  const summaryViewedAt = header?.summaryViewedAt ?? null;
  // 요청자 본인은 서버 canApprove=false보다 먼저 '요청한 분은 승인할 수 없습니다'를 본다(d5 §7.7).
  // 범위를 모두 빼도 승인할 수 없으므로 같은 자리에 그 이유를 보이고 단추를 끈다(대상 칸은 다시 켤 수 있게 남긴다).
  const block =
    approveBlockReason({
      summary,
      status: header?.status ?? '',
      canApprove: header?.canApprove === true,
      requesterId: header?.requesterId ?? '',
      meId: me?.accountId ?? '',
      role: me?.role ?? '',
      designations: me?.designations ?? [],
      summaryViewedAt,
    }) ?? (summary ? exclusionIssues(summary, excluded) : undefined);
  // '모두 뺌'만 대상 칸을 잠그지 않는다. 다른 막힘(요청자 본인·권한·열람 전)은 대상 칸도 글자로만 보인다.
  const targetsFixed = block !== undefined && block !== EXCLUDED_ALL_REASON;

  const notice = (text: string) => {
    setMessage(text);
    setSummaryReload(false);
  };

  const tryApprove = () => {
    if (busy) return;
    const issue = approvalStartIssue({ block, reason, summary, excludedLabels: excluded });
    if (issue) {
      notice(issue);
      return;
    }
    if (!summary) return;
    setMessage('');
    setSummaryReload(false);
    setReauthOpen(true);
  };

  const approve = async (reauthToken: string) => {
    if (busy) return;
    if (!summary) {
      setReauthOpen(false);
      notice('사건 요약을 연 뒤에 승인할 수 있습니다');
      return;
    }
    const issue = approvalStartIssue({ block, reason, summary, excludedLabels: excluded });
    if (issue) {
      setReauthOpen(false);
      notice(issue);
      return;
    }
    // 대화상자는 요청을 보내는 순간 닫는다. 요청이 끝날 때까지 열어 두면 같은 승인을 또 누를 수 있다.
    setReauthOpen(false);
    setBusy(true);
    setMessage('');
    setSummaryReload(false);
    try {
      const [{ createOpsApprovalRequestApproval }] = await Promise.all([import('@peaket/api-client/endpoints/ops')]);
      // 공용 클라이언트가 모든 승인 변경에 If-Match를 요구한다(ConnectedPage와 같은 자리). 부정 예매 승인 경로는 그 판을 읽지 않으므로
      // 화면은 1차 요청의 기본 판을 싣는다(카드의 다른 승인 업무처럼 ETag 응답을 따로 받지 않는다).
      await createOpsApprovalRequestApproval(approvalId, fraudApprovalBody(summary, { reason, excludedLabels: excluded }) as never, {
        headers: { 'x-reauth-token': reauthToken, 'idempotency-key': crypto.randomUUID(), 'If-Match': '"1"' },
      } as never);
      await load();
    } catch (e) {
      const problem = fraudApprovalProblem(e);
      setMessage(problem.message);
      setSummaryReload(problem.code === SUMMARY_NOT_VIEWED);
    } finally {
      setBusy(false);
    }
  };

  const reject = async () => {
    if (busy) return;
    const issue = approvalReasonError(reason);
    if (issue) {
      notice(issue);
      return;
    }
    setBusy(true);
    setMessage('');
    setSummaryReload(false);
    try {
      const [{ createOpsApprovalRequestRejection }] = await Promise.all([import('@peaket/api-client/endpoints/ops')]);
      await createOpsApprovalRequestRejection(approvalId, { reason: reason.trim() } as never, {
        headers: { 'idempotency-key': crypto.randomUUID(), 'If-Match': '"1"' },
      } as never);
      await load();
    } catch (e) {
      const problem = fraudApprovalProblem(e);
      setMessage(problem.message);
      setSummaryReload(problem.code === SUMMARY_NOT_VIEWED);
    } finally {
      setBusy(false);
    }
  };

  const retrySummary = async () => {
    setMessage('');
    setSummaryReload(false);
    await load();
  };

  if (screen === 'config') return <p className="state">관제 API 주소가 설정되지 않았습니다.</p>;
  if (screen === 'forbidden') return <p className="state">권한 없음</p>;
  if (screen === 'loading') return <p className="state">불러오는 중입니다</p>;
  if (screen === 'error') return <p className="state">{message || '승인 업무를 불러오지 못했습니다.'}</p>;

  const idleApproveLabel = summary ? fraudApproveButtonText(summary, excluded) : '승인';
  const approveLabel = busy ? '처리 중입니다' : idleApproveLabel;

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
      <ul className="col" style={{ gap: 8 }}>
        {items.map((r) => {
          const status = String(r.status ?? '');
          const note = fraudApprovalListNote(status);
          return (
            <li key={String(r.approvalId)} className="card-flat pad col" style={{ gap: 4 }}>
              <span>
                <Link to={`/cs/approvals/${String(r.approvalId)}`}>{String(r.approvalId)}</Link>
                {' · '}
                {approvalStatusLabel(status)}
              </span>
              {note ? <span className="t-xs muted">{note}</span> : null}
            </li>
          );
        })}
      </ul>
      {approvalId && header ? (
        <section className="widget">
          <div className="widget-body col" style={{ gap: 16 }}>
            <section className="col" id="fa-req" style={{ gap: 8 }} aria-labelledby="fa-req-h">
              <h2 className="t-sm fw-b" id="fa-req-h">요청 내용</h2>
              <dl className="kv">
                <dt>종류</dt>
                <dd><span className="badge">부정 예매 조치</span> <span className="badge badge-outline">{approvalStatusLabel(header.status)}</span></dd>
                <dt>조치</dt>
                <dd>{fraudActionLabel(header.fraudAction)}</dd>
                <dt>사건</dt>
                <dd className="mono">{header.caseId || '—'}</dd>
                <dt>공연 회차</dt>
                <dd>{header.eventId || '정보 없음'}</dd>
                <dt>대상</dt>
                <dd>{summary ? `${summary.accountCount}계정 ${summary.ticketCount}장` : '사건 요약을 기다리는 중'}</dd>
                <dt>요청</dt>
                <dd>{requesterText(header.requesterName, header.requesterRole)} · {kstText(header.requestedAt)}</dd>
                <dt>승인 기한</dt>
                <dd>{kstText(header.dueAt)}</dd>
              </dl>
              <p className="card-flat pad t-sm">
                <span className="sr-only">요청 근거: </span>"{header.reasonText || '요청 근거가 없습니다'}"
              </p>
            </section>

            <section className="col" id="fa-sum" style={{ gap: 8 }} aria-labelledby="fa-sum-h" aria-busy={summary ? undefined : 'true'}>
              <h2 className="t-sm fw-b" id="fa-sum-h">사건 요약 · 읽기 전용</h2>
              {summary ? (
                <div className="card-flat pad col" style={{ gap: 10 }}>
                  <dl className="kv">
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
                    <dd className="mono t-xs">{summary.snapshotHash || '—'}</dd>
                  </dl>
                  <p className="t-xs muted">계정 원문·IP·연락처·결제 수단 값과 연결 그래프는 승인 화면에 없습니다. 이 요약 열람도 접속기록에 남습니다.</p>
                  <dl className="kv">
                    <dt>요약을 처음 연 시각</dt>
                    <dd>{summaryViewedAt ? kstText(summaryViewedAt) : '아직 없음'}</dd>
                  </dl>
                  {summaryViewedAt ? <p className="t-xs muted">{SUMMARY_VIEWED_NOTE}</p> : null}
                  {header.canApprove && summaryViewedAt === null && !summaryReload ? (
                    <button className="btn btn-outline btn-sm" type="button" onClick={() => void retrySummary()}>
                      요약 다시 불러오기
                    </button>
                  ) : null}
                </div>
              ) : (
                <div className="card-flat pad col" style={{ gap: 10 }} role="status">
                  {[80, 64, 72, 56].map((w) => (
                    <span key={w} className="skel" style={{ height: 16, width: `${w}%` }} />
                  ))}
                  <span className="t-sm muted">사건 요약을 불러오는 중입니다. 요약을 받기 전에는 승인할 수 없습니다.</span>
                </div>
              )}
            </section>

            {summary ? (
              <section className="col" id="fa-tg" style={{ gap: 8 }} aria-labelledby="fa-tg-h">
                <h2 className="t-sm fw-b" id="fa-tg-h">대상 {summary.accountCount}계정 · 표 {summary.ticketCount}장</h2>
                <ul className="col" style={{ gap: 6 }} aria-label="대상 계정">
                  {summaryTargets(summary).map((t) => {
                    const out = excluded.includes(t.label);
                    const line = (
                      <span>
                        {t.label} · 표 {t.ticketIds.length}장 · 소명 {appealOutcomeLabel(t.appealOutcome)}
                        {t.holderTicketIds.length > 0 ? ` · 받은 사람이 가진 표 ${t.holderTicketIds.length}장` : ''}
                        {out ? ' · 뺌' : ''}
                      </span>
                    );
                    return (
                      <li key={t.accountId} style={out ? { opacity: 0.55 } : undefined}>
                        {!targetsFixed ? (
                          <label className="check-row t-sm">
                            <input
                              className="cb"
                              type="checkbox"
                              checked={!out}
                              disabled={busy}
                              onChange={(e) => setExcluded((xs) => (e.target.checked ? xs.filter((x) => x !== t.label) : [...xs, t.label]))}
                            />
                            {line}
                          </label>
                        ) : (
                          <span className="t-sm">{line}</span>
                        )}
                      </li>
                    );
                  })}
                </ul>
                <p className="t-xs muted">뺀 계정·표는 이 요청에서 반려한 것으로 보고, 그 계정에 다른 열린 조치 요청이 없으면 양도 잠금이 풀립니다</p>
              </section>
            ) : null}

            <section className="col" id="fa-act" style={{ gap: 8 }} aria-labelledby="fa-act-h">
              <h2 className="t-sm fw-b" id="fa-act-h">판단</h2>
              <label className="field">
                <span className="label">내 판단 이유 <span className="opt">(필수, 1~1,000자)</span></span>
                <textarea className="textarea" value={reason} onChange={(e) => setReason(e.target.value)} aria-describedby="fa-reason-h" />
                <span className="hint" id="fa-reason-h">{REASON_HINT}</span>
              </label>
              <div className="row" style={{ gap: 8 }}>
                <button
                  className="btn btn-primary"
                  type="button"
                  disabled={block !== undefined || busy}
                  aria-describedby={block ? 'fa-why' : undefined}
                  onClick={tryApprove}
                >
                  {approveLabel}
                </button>
                <button className="btn btn-outline" type="button" disabled={busy} onClick={() => void reject()}>
                  {busy ? '처리 중입니다' : '반려합니다'}
                </button>
              </div>
              {block ? <p className="t-sm tx-danger" id="fa-why">{block}</p> : null}
              <p className="t-xs muted">{fraudResultGuidance(header.fraudAction)}</p>
            </section>
          </div>
        </section>
      ) : null}
      <ReauthDialog
        open={reauthOpen}
        act="APPROVAL"
        title="승인 전에 다시 인증해 주세요"
        description="부정 예매 조치 승인은 되돌릴 수 없습니다. 비밀번호와 인증 앱 코드로 다시 인증하고, 이어서 뜨는 패스키 창에서 확인해 주세요."
        onClose={() => setReauthOpen(false)}
        onDone={(token) => void approve(token)}
      />
    </main>
  );
}
