// 명령 3·11 사후 검토 보고서 폼(d5 §7.3 '명령 11 사후 검토 보고서 폼'·'명령 3 사후 검토 보고서', control-tower §6).
// - 실행 기록·정지 동안의 조치·영향·재개는 ★ 칸이라 서버가 준 값만 글자로 그린다. 값이 없으면 0이 아니라 unavailable 까닭이다.
// - 제출은 실행한 commander, 검토는 실행자가 아닌 commander만 한다. 1인 기간 자기 검토는 서버가 판정한다.
// - 휴대폰은 보고서 보기만 하고 작성·검토 자리에 "태블릿이나 데스크톱에서 합니다"를 둔다.
// - 모든 글은 텍스트 노드로만 그린다(ASVS v5.0.0-1.2.1). 대화상자는 Overlay로 초점을 가둔다.
import { useEffect, useState, type ReactNode } from 'react';
import { roleLabel, stateLabel, typeLabel } from '@/entities/command';
import { StaffName } from '@/features/staff-name';
import { kstDateTime } from '@/shared/lib/kst';
import { Overlay } from '@/shared/ui/Overlay';
import type { CommandDetail } from '../../model/command-actions';
import type { ConsoleLayoutKind, ConsoleRole } from '../../model/command-form';
import {
  assessmentLabel,
  emptyPostReviewConfirmation,
  emptyPostReviewDraft,
  isPostReviewType,
  postReviewConfirmationBodyOf,
  postReviewMode,
  postReviewReportBodyOf,
  postReviewTypeLabel,
  triggerLabel,
  triggersFor,
  impactLinesOf,
  unavailableLabel,
  unavailableReason,
  validatePostReviewConfirmation,
  validatePostReviewReport,
  ASSESSMENT_LABELS,
  type PostReviewAssessment,
  type PostReviewConfirmationBody,
  type PostReviewFollowUpDraft,
  type PostReviewReportDraft,
  type PostReviewSubmitBody,
  type RawPostReview,
} from '../../model/post-review';

export type PostReviewLoad = 'loading' | 'ready' | 'error';

export interface PostReviewDialogProps {
  detail: CommandDetail;
  raw: RawPostReview | null;
  load: PostReviewLoad;
  error: string | null;
  role: ConsoleRole;
  layout: ConsoleLayoutKind;
  myAccountId?: string | null;
  busy: boolean;
  onSubmit: (body: PostReviewSubmitBody) => void;
  onConfirm: (body: PostReviewConfirmationBody) => void;
  onReload: () => void;
  onClose: () => void;
}

/** 실행자·검토자. 서버가 이름을 주지 않으면 계정 ID로 찾는다 */
function Actor({ who }: { who: { displayName?: string | null; adminAccountId?: string; role?: string } | null }) {
  if (!who) return '—';
  return (
    <>
      {who.displayName || <StaffName accountId={who.adminAccountId} />} · {roleLabel(who.role)}
    </>
  );
}

function SystemValue({ label, value, id }: { label: string; value: ReactNode; id?: string }) {
  return (
    <>
      <dt>{label}</dt>
      <dd {...(id ? { id } : {})}>{value}</dd>
    </>
  );
}

/** ★ 칸(실행 기록·정지 동안의 조치·영향·재개·세지 못한 값) */
function SystemBlock({ raw }: { raw: RawPostReview }) {
  return (
    <div className="col" style={{ gap: 8 }}>
      <h3 className="t-sm fw-b">실행 기록과 영향(서버가 채운 값)</h3>
      <dl className="cmd-kv">
        <SystemValue label="명령 사유" value={raw.reason} />
        <SystemValue label="실행자" value={<Actor who={raw.executor} />} />
        <SystemValue label="재인증 확인" value={kstDateTime(raw.execution.reauthAt)} />
        <SystemValue label="처음 전파" value={kstDateTime(raw.execution.dispatchedAt)} />
        <SystemValue label="적용 확인" value={kstDateTime(raw.execution.ackedAt)} />
        <SystemValue label="시도" value={`${raw.execution.attempts}회`} />
        <SystemValue label="정지 시간" value={raw.impact.stopDurationSec === null ? (raw.impact.stopped ? '아직 정지 중' : '—') : `${raw.impact.stopDurationSec}초`} />
        {impactLinesOf(raw.impact).map(({ label, texts }) => (
          <SystemValue
            key={label}
            label={label}
            value={texts.map((text) => (
              <div key={text}>{text}</div>
            ))}
          />
        ))}
        <SystemValue label="재개 요청" value={kstDateTime(raw.resumption.revertRequestedAt)} />
        <SystemValue label="재개" value={kstDateTime(raw.resumption.revertedAt)} />
        <SystemValue label="재개 요청자" value={<Actor who={raw.resumption.requestedBy} />} />
        <SystemValue label="재개 승인자" value={<Actor who={raw.resumption.approvedBy} />} />
      </dl>
      <div className="t-sm">
        <strong>정지 동안 만든 명령</strong>{' '}
        {raw.actionsDuringStop.length === 0 ? <span className="muted">없음</span> : (
          <ul className="col" style={{ gap: 2, margin: '4px 0 0', paddingLeft: 18 }}>
            {raw.actionsDuringStop.map((a) => (
              <li key={a.commandId}>{typeLabel(a.type)} · {stateLabel(a.state)} · {kstDateTime(a.createdAt)}</li>
            ))}
          </ul>
        )}
      </div>
      {raw.unavailable.length > 0 ? (
        <div className="t-xs muted" aria-label="세지 못한 값">
          확인할 수 없음: {raw.unavailable.map((u) => `${unavailableLabel(u.key)}(${unavailableReason(u.reason)})`).join(', ')}
        </div>
      ) : null}
    </div>
  );
}

function FollowUpRows({ rows, onChange }: { rows: readonly PostReviewFollowUpDraft[]; onChange: (rows: PostReviewFollowUpDraft[]) => void }) {
  const set = (i: number, patch: Partial<PostReviewFollowUpDraft>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <fieldset className="col" style={{ gap: 8, border: 0, padding: 0, margin: 0 }}>
      <legend className="label">후속 조치(0개 이상)</legend>
      {rows.map((r, i) => (
        <div key={i} className="col" style={{ gap: 4, padding: 8, border: '1px solid var(--border)', borderRadius: 6 }}>
          <span className="t-xs muted">{i + 1}번째 후속 조치</span>
          <input className="input" aria-label={`${i + 1}번째 후속 조치 할 일`} placeholder="할 일" value={r.task} onChange={(e) => set(i, { task: e.currentTarget.value })} />
          <div className="row wrap" style={{ gap: 8 }}>
            <input className="input" aria-label={`${i + 1}번째 후속 조치 담당`} placeholder="담당" value={r.owner} onChange={(e) => set(i, { owner: e.currentTarget.value })} />
            <input className="input" aria-label={`${i + 1}번째 후속 조치 기한`} placeholder="YYYY-MM-DD" value={r.dueDate} onChange={(e) => set(i, { dueDate: e.currentTarget.value })} />
            <input className="input" aria-label={`${i + 1}번째 후속 조치 이슈 링크`} placeholder="https://…" value={r.issueUrl} onChange={(e) => set(i, { issueUrl: e.currentTarget.value })} />
          </div>
          <button className="btn btn-ghost btn-sm" type="button" onClick={() => onChange(rows.filter((_, j) => j !== i))}>{i + 1}번째 후속 조치 지우기</button>
        </div>
      ))}
      <button className="btn btn-outline btn-sm" type="button" disabled={rows.length >= 50} onClick={() => onChange([...rows, { task: '', owner: '', dueDate: '', issueUrl: '' }])}>후속 조치 추가</button>
    </fieldset>
  );
}

/** 이미 제출한 보고서와 검토 결과(읽기) */
function SubmittedReport({ raw }: { raw: RawPostReview }) {
  if (!raw.report) return <p className="t-sm muted">아직 제출한 보고서가 없습니다.</p>;
  return (
    <div className="col" style={{ gap: 6 }} aria-label="제출한 사후 검토 보고서">
      <h3 className="t-sm fw-b">제출한 보고서</h3>
      <p className="t-sm"><strong>계기</strong> · {triggerLabel(raw.report.trigger)}</p>
      <p className="t-sm" style={{ whiteSpace: 'pre-wrap' }}><strong>무엇을 보고 멈췄는지</strong> · {raw.report.triggerDetail}</p>
      {raw.report.whyNoSecondApproval ? <p className="t-sm" style={{ whiteSpace: 'pre-wrap' }}><strong>2인 승인을 기다리지 않은 이유</strong> · {raw.report.whyNoSecondApproval}</p> : null}
      {raw.report.actionsNote ? <p className="t-sm" style={{ whiteSpace: 'pre-wrap' }}><strong>정지 동안의 조치 설명</strong> · {raw.report.actionsNote}</p> : null}
      {raw.report.impactNote ? <p className="t-sm" style={{ whiteSpace: 'pre-wrap' }}><strong>영향 해석</strong> · {raw.report.impactNote}</p> : null}
      {raw.report.followUps && raw.report.followUps.length > 0 ? (
        <div className="t-sm"><strong>후속 조치</strong>
          <ul className="col" style={{ gap: 2, margin: '4px 0 0', paddingLeft: 18 }}>
            {raw.report.followUps.map((f, i) => <li key={i}>{[f.task, f.owner, f.dueDate, f.issueUrl].filter(Boolean).join(' · ') || '—'}</li>)}
          </ul>
        </div>
      ) : null}
      <p className="t-xs muted">제출 {kstDateTime(raw.submittedAt)}{raw.late ? ' · 늦은 제출' : ''}</p>
      {raw.confirmedAt ? (
        <p className="t-sm">
          <strong>검토</strong> · {assessmentLabel(raw.assessment)} · {raw.comment ?? '—'} (<Actor who={raw.reviewer} />, {kstDateTime(raw.confirmedAt)}{raw.soloSelfReview ? ', 1인 기간 자기 검토' : ''})
        </p>
      ) : raw.confirmDueAt ? (
        <p className="t-xs muted">검토 기한 {kstDateTime(raw.confirmDueAt)}</p>
      ) : null}
    </div>
  );
}

export function PostReviewDialog(props: PostReviewDialogProps) {
  const { detail, raw, load, error, role, layout, myAccountId, busy, onSubmit, onConfirm, onReload, onClose } = props;
  const type = isPostReviewType(detail.type) ? detail.type : 'AUTOMATION_STOP';
  const [draft, setDraft] = useState<PostReviewReportDraft>(emptyPostReviewDraft);
  const [review, setReview] = useState(emptyPostReviewConfirmation);
  const [touched, setTouched] = useState(false);
  const mode = postReviewMode({ role, layout, raw, myAccountId });
  const reportError = validatePostReviewReport(type, draft);
  const confirmError = validatePostReviewConfirmation(review);
  const due = raw?.dueAt ?? detail.postReviewDueAt ?? null;

  // 다른 보고서로 바뀌면 쓰던 값을 버린다(사유·검토 의견을 다른 명령에 섞지 않는다)
  useEffect(() => {
    setDraft(emptyPostReviewDraft());
    setReview(emptyPostReviewConfirmation());
    setTouched(false);
  }, [raw?.commandId, raw?.submittedAt]);

  const submit = () => {
    setTouched(true);
    const body = postReviewReportBodyOf(type, draft);
    if (body) onSubmit(body);
  };
  const confirm = () => {
    setTouched(true);
    const body = postReviewConfirmationBodyOf(review);
    if (body) onConfirm(body);
  };

  return (
    <Overlay onClose={busy ? undefined : onClose}>
      <section className="dialog col" role="dialog" aria-modal="true" aria-labelledby="pr-h" aria-describedby="pr-d" style={{ maxWidth: 760, gap: 10 }}>
        <h2 className="dialog-title" id="pr-h">사후 검토 보고서 · {postReviewTypeLabel(type)}</h2>
        <p className="t-sm muted" id="pr-d">
          작성은 명령을 실행한 총괄 책임자가 실행 시각부터 48시간 안에, 검토는 실행자가 아닌 총괄 책임자가 제출 뒤 7일 안에 합니다. 보고서는 재개(2인 승인)의 조건이 아닙니다.
        </p>
        <p className="t-sm">작성 기한 {kstDateTime(due)}{raw?.late ? ' · 늦은 제출' : ''}</p>

        {load === 'loading' ? <p className="t-sm muted">사후 검토 보고서를 불러오는 중…</p> : null}
        {load === 'error' ? (
          <div className="col" style={{ gap: 8 }}>
            <p className="t-sm" role="alert" style={{ color: 'var(--danger)' }}>{error ?? '사후 검토 보고서를 불러오지 못했습니다.'}</p>
            <button className="btn btn-outline" type="button" onClick={onReload}>다시 불러오기</button>
          </div>
        ) : null}

        {raw ? (
          <>
            <SystemBlock raw={raw} />
            {raw.submittedAt ? <SubmittedReport raw={raw} /> : null}

            {mode.mode === 'submit' ? (
              <div className="col" style={{ gap: 8 }}>
                <h3 className="t-sm fw-b">보고서 쓰기</h3>
                <label className="field"><span className="label">계기(필수)</span>
                  <select className="input" value={draft.trigger} onChange={(e) => setDraft({ ...draft, trigger: e.currentTarget.value as PostReviewReportDraft['trigger'] })}>
                    <option value="">계기를 고르세요</option>
                    {triggersFor(type).map((t) => <option key={t} value={t}>{triggerLabel(t)}</option>)}
                  </select>
                </label>
                <label className="field"><span className="label">무엇을 보고 멈췄는지(필수)</span>
                  <textarea className="textarea" rows={3} maxLength={2000} value={draft.triggerDetail} onChange={(e) => setDraft({ ...draft, triggerDetail: e.currentTarget.value })} />
                </label>
                {type === 'AUTOMATION_STOP' ? (
                  <label className="field"><span className="label">2인 승인을 기다리지 않은 이유(필수)</span>
                    <textarea className="textarea" rows={3} maxLength={2000} value={draft.whyNoSecondApproval} onChange={(e) => setDraft({ ...draft, whyNoSecondApproval: e.currentTarget.value })} />
                  </label>
                ) : null}
                <label className="field"><span className="label">정지 동안의 조치에 덧붙일 설명(선택)</span>
                  <textarea className="textarea" rows={2} maxLength={2000} value={draft.actionsNote} onChange={(e) => setDraft({ ...draft, actionsNote: e.currentTarget.value })} />
                </label>
                <label className="field"><span className="label">영향 해석(선택)</span>
                  <textarea className="textarea" rows={2} maxLength={2000} value={draft.impactNote} onChange={(e) => setDraft({ ...draft, impactNote: e.currentTarget.value })} />
                </label>
                <FollowUpRows rows={draft.followUps} onChange={(followUps) => setDraft({ ...draft, followUps })} />
                {touched && reportError ? <p className="t-sm" role="alert" id="pr-hint" style={{ color: 'var(--danger)' }}>{reportError}</p> : <p className="hint" id="pr-hint">계기와 설명을 채우면 제출할 수 있습니다.</p>}
                <div className="dialog-actions">
                  <button className="btn btn-outline" type="button" onClick={onClose} disabled={busy}>닫기</button>
                  <button className="btn btn-primary" type="button" aria-disabled={reportError !== null || busy} aria-describedby="pr-hint" disabled={busy} onClick={submit}>보고서를 제출하고 검토를 요청합니다</button>
                </div>
              </div>
            ) : null}

            {mode.mode === 'confirm' ? (
              <div className="col" style={{ gap: 8 }}>
                <h3 className="t-sm fw-b">검토</h3>
                <label className="field"><span className="label">정지가 적절했는가(필수)</span>
                  <select className="input" value={review.assessment} onChange={(e) => setReview({ ...review, assessment: e.currentTarget.value as PostReviewAssessment | '' })}>
                    <option value="">판단을 고르세요</option>
                    {(Object.keys(ASSESSMENT_LABELS) as PostReviewAssessment[]).map((a) => <option key={a} value={a}>{assessmentLabel(a)}</option>)}
                  </select>
                </label>
                <label className="field"><span className="label">검토 의견(필수)</span>
                  <textarea className="textarea" rows={3} maxLength={2000} value={review.comment} onChange={(e) => setReview({ ...review, comment: e.currentTarget.value })} />
                </label>
                {touched && confirmError ? <p className="t-sm" role="alert" id="pr-hint" style={{ color: 'var(--danger)' }}>{confirmError}</p> : <p className="hint" id="pr-hint">판단과 의견을 채우면 검토를 마칩니다.</p>}
                <div className="dialog-actions">
                  <button className="btn btn-outline" type="button" onClick={onClose} disabled={busy}>닫기</button>
                  <button className="btn btn-primary" type="button" aria-disabled={confirmError !== null || busy} aria-describedby="pr-hint" disabled={busy} onClick={confirm}>검토를 마칩니다</button>
                </div>
              </div>
            ) : null}

            {mode.mode === 'view' ? (
              <div className="col" style={{ gap: 8 }}>
                {mode.reason ? <p className="t-sm" role="status">{mode.reason}</p> : null}
                {layout === 'phone' ? <p className="t-sm muted">보고서 작성과 검토는 태블릿이나 데스크톱에서 합니다</p> : null}
                <div className="dialog-actions"><button className="btn btn-outline" type="button" onClick={onClose}>닫기</button></div>
              </div>
            ) : null}

            {mode.mode === 'done' ? (
              <div className="col" style={{ gap: 8 }}>
                <p className="t-sm" role="status">검토를 마쳤습니다{raw.soloSelfReview ? ' · 1인 기간 자기 검토' : ''}.</p>
                <div className="dialog-actions"><button className="btn btn-outline" type="button" onClick={onClose}>닫기</button></div>
              </div>
            ) : null}
          </>
        ) : load === 'ready' ? (
          <div className="col" style={{ gap: 8 }}>
            <p className="t-sm muted">표시할 사후 검토 보고서가 없습니다.</p>
            <div className="dialog-actions"><button className="btn btn-outline" type="button" onClick={onClose}>닫기</button></div>
          </div>
        ) : load === 'error' ? (
          <div className="dialog-actions"><button className="btn btn-outline" type="button" onClick={onClose}>닫기</button></div>
        ) : null}
      </section>
    </Overlay>
  );
}
